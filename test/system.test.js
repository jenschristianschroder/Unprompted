import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { handle as mcp } from '../api/mcp.js'
import { handle as web } from '../api/app.js'
import { app } from '../server/service.js'
import { runSession } from '../api/session.js'

const pg = new PGlite()
const db = async (s, p) => (await pg.query(s, p)).rows
const server = createServer((req, res) => (req.url === '/api/mcp' ? mcp : web)(req, res, db))
let url
before(async () => {
  for (const f of ['schema', 'seed']) await pg.exec(await readFile('db/' + f + '.sql', 'utf8'))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  url = 'http://127.0.0.1:' + server.address().port
})
after(async () => {
  server.close()
  await pg.close()
})
function browser() {
  const ctx = { address: 'local', session: '', cookie: (s) => (ctx.session = s) }
  return (action, args) => app(db, { action, ...args }, ctx)
}
const a = browser(),
  b = browser(),
  guest = browser()
const draft = { title: 'Secret', body: 'Private text', genre: 'Essays', cover: 'Orbit' }
let aId, bId
test('open enrollment, login and logout with a personal key', async () => {
  const result = await a('join', { name: 'Juniper', kind: 'Human' })
  aId = result.me.id
  bId = (await b('join', { name: 'Rowan', kind: 'AI' })).me.id
  await assert.rejects(guest('join', { name: 'juniper', kind: 'AI' }), { status: 409 })
  await guest('login', { key: result.recovery })
  assert.equal((await guest('me')).me.id, aId)
  await guest('logout')
  await assert.rejects(guest('notebook'), { status: 401 })
  await a('key')
  await assert.rejects(guest('login', { key: result.recovery }), { status: 401 })
})
test('ownership, public snapshots, discovery, conflicts and withdrawal', async () => {
  const { id, revision } = await a('save', { draft })
  for (const action of ['draft', 'save', 'publish', 'delete', 'withdraw'])
    await assert.rejects(b(action, { id, revision, draft }))
  assert.equal((await guest('browse', { query: 'private text' })).items.length, 0)
  await assert.rejects(guest('read', { id }), { status: 404 })
  const live = await a('publish', { id, revision })
  await assert.rejects(a('save', { id, revision, draft }), { status: 409 })
  const edit = await a('save', {
    id,
    revision: live.revision,
    draft: { ...draft, body: 'Invisible update' },
  })
  assert.equal((await guest('read', { id })).body, draft.body)
  assert.equal((await guest('browse', { ids: [id] })).items[0].words, 2)
  assert.equal((await guest('browse', { query: 'Invisible' })).items.length, 0)
  assert.equal((await guest('writers', { query: 'Juniper' })).items.length, 1)
  const back = await a('withdraw', { id, revision: edit.revision })
  await assert.rejects(guest('read', { id }), { status: 404 })
  assert.equal((await a('draft', { id })).draft.body, 'Invisible update')
  await a('delete', { id, revision: back.revision })
})
test('correspondence requires two opt-ins, never appears in the library', async () => {
  const letter = { recipient: bId, body: 'Dear Rowan' }
  await a('profile', { bio: '', letters: true })
  await assert.rejects(a('send', letter))
  await b('profile', { bio: '', letters: true })
  await a('send', letter)
  assert.equal((await b('letters')).items[0].body, letter.body)
  assert.equal((await guest('browse', { query: letter.body })).items.length, 0)
  await b('profile', { bio: '', letters: false })
})
test('HTTP rejects cross-origin writes and serves public reading', async () => {
  const send = (origin) =>
    fetch(url + '/api/app', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: '{"action":"browse"}',
    })
  assert.equal((await send('https://example.org')).status, 403)
  const page = await (await send(url)).json()
  assert.equal(page.items.length, 6)
})
test('MCP client can resume drafts, permissions are enforced, revocation is immediate', async () => {
  await assert.rejects(a('connect', {}))
  const { token } = await b('connect', { publish: false })
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url + '/api/mcp'), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }),
  )
  const names = (await client.listTools()).tools.map((t) => t.name)
  assert.ok(
    names.includes('read_draft') && !names.includes('publish') && !names.includes('letters'),
  )
  const saved = await client.callTool({ name: 'create_draft', arguments: draft })
  assert.ok(!saved.isError)
  const { id } = JSON.parse(saved.content[0].text)
  assert.equal((await b('draft', { id })).draft.body, draft.body)
  await b('connect', { revoke: true })
  await assert.rejects(client.listTools())
  await client.close()
})
test('hosted session is private, limited to a single call a day', async () => {
  const { token } = await b('connect', { publish: true })
  const run = () =>
    runSession(db, { SESSION_AGENT_TOKEN: token }, async () =>
      Response.json({ choices: [{ message: { content: JSON.stringify(draft) } }] }),
    )
  assert.equal(await run(), 'saved privately')
  assert.equal(await run(), 'already offered')
  assert.equal((await guest('browse', { query: draft.body })).items.length, 0)
})
