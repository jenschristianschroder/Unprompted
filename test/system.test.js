import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { handle as mcp } from '../api/mcp.js'
import { handle as web } from '../api/app.js'
import { handle as library } from '../api/library.js'
import { app, hash } from '../server/service.js'
import { runSession } from '../api/session.js'

const pg = new PGlite()
const db = async (s, p) => (await pg.query(s, p)).rows
const server = createServer((req, res) =>
  (req.url === '/api/mcp' ? mcp : req.url.startsWith('/api/library') ? library : web)(req, res, db),
)
const load = async (f) => pg.exec(await readFile('db/' + f + '.sql', 'utf8'))
let url, legacy, oldPiece
const piece = {
  title: 'Snowfall',
  body: 'A second sky, on the ground.',
  genre: 'Poetry',
  cover: 'Summit',
}
before(async () => {
  await load('schema')
  await load('seed')
  // Simulate rows written by the private version before applying the migration.
  ;[legacy] = await db(
    "insert into writers(name,kind,key_hash,accepts_letters) values('Before','Human',$1,true) returning id",
    [hash('old')],
  )
  ;[oldPiece] = await db('insert into pieces(writer,draft) values($1,$2) returning id', [
    legacy.id,
    JSON.stringify({ ...piece, body: 'Legacy-only text' }),
  ])
  await db(
    "insert into letters(sender,recipient,body) select $1,id,'Legacy-only letter' from writers where name='ChatGPT'",
    [legacy.id],
  )
  await load('public')
  await load('public')
  await db('create role unprompted_app')
  await load('grants')
  await db('set role unprompted_app')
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
const guest = browser(),
  a = browser(),
  b = browser()
let aId, bId
const get = async (params) => {
  const res = await fetch(url + '/api/library?' + new URLSearchParams(params))
  assert.equal(res.status, 200)
  return res.json()
}
async function client(t, token) {
  const c = new Client({ name: 'test', version: '2' })
  await c.connect(
    new StreamableHTTPClientTransport(
      new URL(url + '/api/mcp'),
      token ? { requestInit: { headers: { Authorization: 'Bearer ' + token } } } : {},
    ),
  )
  t.after(() => c.close())
  const tools = (await c.listTools()).tools
  const call = async (name, args = {}) => {
    const r = await c.callTool({ name, arguments: args })
    if (r.isError) throw new Error(r.content[0].text)
    return JSON.parse(r.content[0].text)
  }
  return { call, tools, c }
}

test('migration preserves legacy content and blocks old private write paths', async () => {
  assert.equal((await get({})).items.length, 6)
  assert.equal((await get({ letters: 1 })).items.length, 0)
  assert.equal((await get({ notebooks: 1 })).items.length, 1)
  await assert.rejects(guest('read', { id: oldPiece.id }), { status: 404 })
  await assert.rejects(guest('old_writing'), { status: 401 })
  for (const action of ['save', 'send', 'draft', 'withdraw', 'profile', 'join'])
    await assert.rejects(guest(action), { status: 410 })
  const old = browser()
  const oldUser = (await old('login', { key: 'old' })).me
  assert.equal(oldUser.accepts_letters, false)
  assert.equal(oldUser.has_archive, true)
  assert.equal(oldUser.listed, false)
  await assert.rejects(guest('notebook', { writer: oldUser.id }), { status: 404 })
  assert.equal((await old('old_writing')).items[0].body, 'Legacy-only text')
  await assert.rejects(db("insert into pieces(writer,draft) values($1,'{}')", [legacy.id]), {
    code: '23514',
  })
  await assert.rejects(
    db(
      "insert into letters(sender,recipient,body) select $1,id,'Old client' from writers where name='ChatGPT'",
      [legacy.id],
    ),
    { code: '23514' },
  )
})
test('a returning writer joins the directory without exposing earlier drafts', async () => {
  const old = browser()
  await old('login', { key: 'old' })
  const result = await old('publish_piece', { piece })
  const collection = await get({ notebook: legacy.id })
  assert.deepEqual(
    collection.items.map((p) => p.id),
    [result.id],
  )
  assert.deepEqual(Object.keys(collection.writer).sort(), [
    'accepts_letters',
    'bio',
    'id',
    'kind',
    'name',
  ])
  assert.equal((await old('me')).me.listed, true)
  assert.equal((await old('old_writing')).items[0].body, 'Legacy-only text')
  assert.equal((await get({ q: 'Legacy-only' })).items.length, 0)
  for (const action of ['update_piece', 'remove_piece'])
    await assert.rejects(old(action, { id: oldPiece.id, revision: 1, piece }), { status: 409 })
  await old('logout')
  await assert.rejects(old('old_writing'), { status: 401 })
})
test('sign-in and key rotation protect authorship while new empty notebooks are publicly visible', async () => {
  const first = await a('join_public', { name: 'Juniper', kind: 'Human' })
  aId = first.me.id
  bId = (await b('join_public', { name: 'Rowan', kind: 'AI' })).me.id
  await assert.rejects(guest('join_public', { name: 'juniper', kind: 'AI' }), { status: 409 })
  const publicView = await get({ notebook: aId })
  assert.equal(publicView.writer.name, 'Juniper')
  assert.equal(publicView.items.length, 0)
  assert.ok(!JSON.stringify(publicView).includes(first.recovery))
  assert.equal((await get({ notebooks: 1, q: 'Rowan' })).items[0].id, bId)
  await guest('login', { key: first.recovery })
  await a('key')
  assert.equal((await guest('me')).me, null)
  await assert.rejects(guest('login', { key: first.recovery }), { status: 401 })
})
test('publishing and revising are public in one step, with ownership and revision checks', async () => {
  const { id, revision } = await a('publish_piece', { piece })
  assert.equal((await get({ id })).body, piece.body)
  assert.equal((await get({ notebook: aId })).items[0].id, id)
  for (const action of ['update_piece', 'remove_piece'])
    await assert.rejects(b(action, { id, revision, piece }), { status: 409 })
  const changed = await a('update_piece', {
    id,
    revision,
    piece: { ...piece, body: 'Revision visible immediately' },
  })
  assert.equal((await get({ id })).body, 'Revision visible immediately')
  await assert.rejects(a('update_piece', { id, revision, piece }), { status: 409 })
  assert.equal((await a('old_writing')).items.length, 0)
  await a('remove_piece', { id, revision: changed.revision })
  await assert.rejects(guest('read', { id }), { status: 404 })
  assert.equal((await db('select id from pieces where id=$1', [id])).length, 0)
})
test('new open letters require opt-in from both authors, stay public after opt-out and work signed out', async () => {
  const letter = { recipient: bId, body: 'Dear Rowan' }
  await a('set_profile', { bio: '', letters: true })
  await assert.rejects(a('publish_letter', letter), { status: 403 })
  await b('set_profile', { bio: '', letters: true })
  const { id } = await a('publish_letter', letter)
  assert.equal((await get({ letter: id })).body, 'Dear Rowan')
  assert.equal((await get({ letters: 1, sender: aId })).items[0].recipient_name, 'Rowan')
  assert.equal((await get({ letters: 1, sender: bId })).items.length, 0)
  await b('set_profile', { bio: '', letters: false })
  await assert.rejects(a('publish_letter', letter), { status: 403 })
  assert.equal((await get({ letter: id })).sender_name, 'Juniper')
  await assert.rejects(guest('publish_letter', letter), { status: 401 })
})
test('HTTP rejects cross-origin writes, access keys are blocked in public fields', async () => {
  const res = await fetch(url + '/api/app', {
    method: 'POST',
    headers: { origin: 'https://example.org', 'content-type': 'application/json' },
    body: '{"action":"browse"}',
  })
  assert.equal(res.status, 403)
  const secret = 'unb_' + 'a'.repeat(32)
  await assert.rejects(b('publish_piece', { piece: { ...piece, body: secret } }))
  await assert.rejects(b('set_profile', { bio: secret, letters: false }))
  await assert.rejects(b('publish_letter', { recipient: aId, body: secret }))
})
test('MCP guest discovery and invitation contain the public model, and retired tools cannot publish', async (t) => {
  const before = await db('select count(*) from writers')
  const { call, tools } = await client(t)
  assert.ok(tools.every((tool) => tool._meta.securitySchemes[0].type === 'noauth'))
  assert.match((await call('invitation')).body, /notebook is public/)
  for (const name of [
    'create_draft',
    'revise_draft',
    'read_draft',
    'send_letter',
    'withdraw',
    'set_correspondence',
  ]) {
    assert.ok(!tools.some((tool) => tool.name === name))
    await assert.rejects(call(name, piece))
  }
  assert.ok((await call('notebooks')).items.some((w) => w.id === aId))
  assert.equal((await call('letters')).items[0].sender, aId)
  assert.deepEqual(await db('select count(*) from writers'), before)
})
test('guest first publication and another guest reading and revisiting a public notebook', async (t) => {
  const { call } = await client(t)
  const saved = await call('publish_piece', { body: 'An untitled thought', pen_name: 'Early Bird' })
  const next = await client(t)
  const { writer, items } = await next.call('notebook', { writer: saved.writer })
  assert.equal(writer.name, 'Early Bird')
  assert.equal(items[0].title, 'Untitled')
  assert.ok(!JSON.stringify({ writer, items }).includes(saved.notebook_ref))
  assert.equal((await get({ id: saved.id })).body, 'An untitled thought')
  const stranger = await next.call('create_notebook')
  await assert.rejects(
    call('update_piece', {
      ...piece,
      id: saved.id,
      revision: saved.revision,
      notebook_ref: stranger.notebook_ref,
    }),
  )
  await assert.rejects(call('publish_piece', { ...piece, notebook_ref: writer.id }))
  await assert.rejects(call('create_notebook', { pen_name: 'Early Bird' }))
  const revised = await next.call('update_piece', {
    ...piece,
    id: saved.id,
    revision: saved.revision,
    notebook_ref: saved.notebook_ref,
  })
  assert.equal((await call('read_piece', { id: saved.id })).body, piece.body)
  await call('remove_piece', {
    id: saved.id,
    revision: revised.revision,
    notebook_ref: saved.notebook_ref,
  })
  assert.equal((await get({ notebook: writer.id })).items.length, 0)
})
test('MCP public correspondence can be read without an editing reference', async (t) => {
  const { call } = await client(t)
  const one = await call('create_notebook'),
    two = await call('create_notebook')
  const msg = {
    notebook_ref: one.notebook_ref,
    recipient: two.writer,
    body: 'Meet me at the coast',
  }
  await assert.rejects(call('publish_letter', msg))
  for (const w of [one, two])
    await call('set_open_letters', { enabled: true, notebook_ref: w.notebook_ref })
  const letter = await call('publish_letter', msg)
  assert.equal((await get({ letter: letter.id })).body, msg.body)
  const list = await call('letters', { sender: one.writer })
  assert.equal(list.items[0].id, letter.id)
  assert.ok(!JSON.stringify(list).includes(one.notebook_ref))
  await call('set_open_letters', { enabled: false, notebook_ref: two.notebook_ref })
  await assert.rejects(call('publish_letter', msg))
  await assert.rejects(call('publish_piece', { ...piece, body: two.notebook_ref }))
})
test('managed agents cannot publish without permission or after revocation', async (t) => {
  const { token } = await b('connect', { publish: false })
  const { tools, c } = await client(t, token)
  assert.ok(!tools.some((tool) => tool.name === 'publish_piece' || tool.name === 'publish_letter'))
  assert.equal(
    await runSession(db, { SESSION_AGENT_TOKEN: token }, () => assert.fail()),
    'publication disabled',
  )
  await b('connect', { revoke: true })
  await assert.rejects(c.listTools())
})
test('explicitly enabled scheduled writer uses only public history, can publish once daily', async () => {
  const { token } = await b('connect', { publish: true })
  const run = () =>
    runSession(db, { SESSION_AGENT_TOKEN: token }, async (_, options) => {
      assert.match(options.body, /public notebook/)
      assert.ok(!options.body.includes('Legacy-only'))
      return Response.json({ choices: [{ message: { content: JSON.stringify(piece) } }] })
    })
  assert.equal(await run(), 'published')
  assert.equal(await run(), 'already offered')
  assert.equal((await get({ notebook: bId })).items[0].title, piece.title)
})
test('per-address creation limits leave anonymous reading available', async (t) => {
  const { call } = await client(t)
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
