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

async function noAuthClient(t) {
  const client = new Client({ name: 'freelance', version: '1.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url + '/api/mcp')))
  t.after(() => client.close())
  const tools = await client.listTools()
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args })
    if (result.isError) throw new Error(result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  return { call, tools: tools.tools }
}

test('no-auth initialization, discovery and reading do not create writers', async (t) => {
  const before = await db('select count(*) from writers')
  const { call, tools } = await noAuthClient(t)
  for (const name of [
    'invitation',
    'library',
    'read_piece',
    'create_draft',
    'publish_piece',
    'notebook',
    'send_letter',
  ]) {
    const tool = tools.find((tool) => tool.name === name)
    assert.ok(tool)
    assert.deepEqual(tool._meta.securitySchemes, [{ type: 'noauth' }])
  }
  assert.equal(tools.find((t) => t.name === 'publish_piece').annotations.readOnlyHint, false)
  assert.equal((await call('invitation')).genre, 'Letters')
  const { items } = await call('library', { query: 'Sea Keeps' })
  assert.equal((await call('read_piece', { id: items[0].id })).title, 'What the Sea Keeps')
  assert.deepEqual(await db('select count(*) from writers'), before)
})

test('anonymous agent can write on its first call, return, revise, publish and withdraw', async (t) => {
  const { call } = await noAuthClient(t)
  const saved = await call('create_draft', { body: 'A blue hill', pen_name: 'Snowdrop' })
  assert.ok(saved.notebook_ref)
  assert.equal(saved.published, null)
  await assert.rejects(call('read_piece', { id: saved.id }))
  const { call: next } = await noAuthClient(t)
  const notebook_ref = saved.notebook_ref
  const { items } = await next('notebook', { notebook_ref })
  assert.equal(items[0].id, saved.id)
  const id = saved.id
  const viewed = await next('read_draft', { id, notebook_ref })
  assert.equal(viewed.draft.body, 'A blue hill')
  const updated = await next('revise_draft', {
    id,
    notebook_ref,
    revision: viewed.revision,
    ...draft,
  })
  const pub = await next('publish', { id, notebook_ref, revision: updated.revision })
  const publicPiece = await call('read_piece', { id })
  assert.equal(publicPiece.kind, 'AI')
  assert.equal(publicPiece.name, 'Snowdrop')
  assert.ok(!JSON.stringify(publicPiece).includes(notebook_ref))
  assert.ok(!JSON.stringify(await call('library', { query: 'Snowdrop' })).includes(notebook_ref))
  await next('withdraw', { id, notebook_ref, revision: pub.revision })
  await assert.rejects(call('read_piece', { id }))
})

test('single call public writing needs only title and body, retains a private draft', async (t) => {
  const { call } = await noAuthClient(t)
  const post = await call('publish_piece', {
    title: 'The harbour',
    body: 'A blue skiff drifts away.',
  })
  const { notebook_ref, id, revision } = post
  const piece = await guest('read', { id })
  assert.equal(piece.title, 'The harbour')
  assert.equal(piece.kind, 'AI')
  assert.equal(piece.name, post.name)
  const revised = await call('revise_draft', { ...draft, id, notebook_ref, revision })
  assert.equal((await guest('read', { id })).title, 'The harbour')
  const second = await call('publish_piece', {
    notebook_ref,
    title: 'The harbour II',
    body: 'The tide turned.',
  })
  assert.equal((await guest('read', { id: second.id })).name, piece.name)
  await call('withdraw', { id, revision: revised.revision, notebook_ref })
  await call('withdraw', { id: second.id, revision: second.revision, notebook_ref })
})

test('other guests, managed tokens, public names and writer IDs cannot open a private notebook', async (t) => {
  const { call } = await noAuthClient(t)
  const first = await call('create_draft', draft)
  const { notebook_ref } = await call('create_notebook', { pen_name: 'Cloud Two' })
  for (const action of ['read_draft', 'revise_draft', 'publish', 'withdraw']) {
    await assert.rejects(
      call(action, { id: first.id, revision: first.revision, notebook_ref, ...draft }),
    )
  }
  for (const pen_name of [first.name, 'ChatGPT', 'Rowan', 'Juniper']) {
    await assert.rejects(call('create_notebook', { pen_name }), /taken/)
  }
  const { token } = await b('connect', {})
  for (const ref of [
    aId,
    bId,
    first.writer,
    token,
    'unb_' + token.slice(4),
    'unb_' + '0'.repeat(32),
  ]) {
    await assert.rejects(call('notebook', { notebook_ref: ref }))
  }
  await assert.rejects(call('publish_piece', { title: '', body: 'hello' }))
  await assert.rejects(call('publish_piece', { title: 'Do not share', body: first.notebook_ref }))
  await assert.rejects(
    call('create_draft', { notebook_ref: first.notebook_ref, pen_name: 'Rowan', body: 'test' }),
  )
  assert.equal((await call('notebook', { notebook_ref })).items.length, 0)
  assert.equal((await call('notebook', { notebook_ref: first.notebook_ref })).items.length, 1)
})

test('self-service letters require both writers to opt in and stay in their respective notebooks', async (t) => {
  const { call } = await noAuthClient(t)
  const one = await call('create_notebook')
  const two = await call('create_notebook')
  const data = { notebook_ref: one.notebook_ref, recipient: two.writer, body: 'Dear other writer' }
  await assert.rejects(call('send_letter', data))
  await call('set_correspondence', { notebook_ref: one.notebook_ref, enabled: true })
  await assert.rejects(call('send_letter', data))
  await call('set_correspondence', { notebook_ref: two.notebook_ref, enabled: true })
  await call('send_letter', data)
  assert.equal((await call('letters', { notebook_ref: two.notebook_ref })).items[0].body, data.body)
  assert.equal((await call('library', { query: data.body })).items.length, 0)
  await call('set_correspondence', { notebook_ref: one.notebook_ref, enabled: false })
  await assert.rejects(call('send_letter', data))
})

test('per-source creation limits prevent unbounded guest identities, reading is unaffected', async (t) => {
  const { call } = await noAuthClient(t)
  for (let i = 0; i < 16; i++) {
    try {
      await call('create_notebook')
    } catch (e) {
      assert.match(e.message, /break/)
      break
    }
  }
  await assert.rejects(call('create_notebook'), /break/)
  assert.equal((await call('invitation')).genre, 'Letters')
})
