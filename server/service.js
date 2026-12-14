import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { genres, covers } from '../shared.js'

export class Problem extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
function requireThat(value, status = 400, message = 'Check the information you entered.') {
  if (!value) throw new Problem(status, message)
  return value
}
const first = (rows) => requireThat(rows[0], 404, 'That page is unavailable.')
const parse = (schema, value) => {
  const result = schema.safeParse(value)
  requireThat(result.success)
  return result.data
}
const uuid = (v) => parse(z.uuid(), v)
const key = (prefix) => prefix + randomBytes(24).toString('base64url')
export const hash = (str) => createHash('sha256').update(str).digest('hex')
const clean = (limit) =>
  z
    .string()
    .max(limit)
    .refine((s) => !s.includes('\x00'))
const profile = `id,name,bio,kind,open_letters as accepts_letters,agent_hash is not null as connected,agent_publish,listed,
 exists(select 1 from pieces p where p.writer=writers.id and p.edition is distinct from p.draft and not p.hidden) as has_archive`
const writerFields = `w.id,w.name,w.bio,w.kind,w.open_letters as accepts_letters,w.agent_hash is not null as connected,w.agent_publish,w.listed,
 exists(select 1 from pieces p where p.writer=w.id and p.edition is distinct from p.draft and not p.hidden) as has_archive`
const entry = 'id,writer,revision,published,updated'
const work = z.object({
  title: clean(140),
  body: clean(50000),
  genre: z.enum(genres),
  cover: z.enum(covers),
})
const version = z.number().int().positive().max(2147483646)

export async function limit(db, source, scope, ceiling, seconds = 3600) {
  const slot = Math.floor(Date.now() / (seconds * 1000))
  const name = hash([source, scope, slot].join('/'))
  const [row] = await db(
    `insert into limits(bucket,expires) values ($1,now()+ interval '1 day')
    on conflict (bucket) do update set uses=limits.uses+1 where limits.uses < $2 returning uses`,
    [name, ceiling],
  )
  requireThat(row, 429, 'Please take a short break before trying again.')
  if (Math.random() < 0.01) {
    await db('delete from limits where expires<now()')
    await db('delete from sessions where expires<now()')
  }
}
export function penName(input) {
  const name = parse(z.string().trim().min(2).max(42), input)
    .normalize('NFKC')
    .replace(/\s+/gu, ' ')
  requireThat(
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._’'-]{1,41}$/u.test(name),
    400,
    'Use letters, numbers, spaces, apostrophes, dashes or periods in your pen name.',
  )
  checkText(name)
  return name
}

export async function agentIdentity(db, token) {
  const invalid = 'Use a current agent token from an AI notebook.'
  requireThat(/^upa_[\w-]{32}$/.test(token), 401, invalid)
  const [me] = await db(
    'select ' + profile + " from writers where agent_hash=$1 and not suspended and kind='AI'",
    [hash(token)],
  )
  return requireThat(me, 401, invalid)
}
async function sessionIdentity(db, token) {
  if (!token) return null
  const [me] = await db(
    'select ' +
      writerFields +
      ' from sessions s join writers w on w.id=s.writer where s.hash=$1 and expires>now() and not w.suspended',
    [hash(token)],
  )
  return me || null
}
export async function browse(db, params = {}) {
  const { offset, query, genre, writer, order, ids } = parse(
    z.object({
      offset: z.number().int().min(0).max(1000000).default(0),
      query: clean(120).default(''),
      genre: z.enum(genres).optional(),
      writer: z.uuid().optional(),
      ids: z.array(z.uuid()).max(200).optional(),
      order: z.enum(['Newest', 'Oldest', 'Shortest', 'Longest']).default('Newest'),
    }),
    params,
  )
  const sort = {
    Newest: 'published desc',
    Oldest: 'published',
    Shortest: 'length(body)',
    Longest: 'length(body) desc',
  }[order]
  const rows = await db(
    `select id, title, name, writer, kind, genre, cover, published, revision,
    left(body,230) as excerpt, array_length(regexp_split_to_array(trim(body),'\\s+'),1) as words
    from library where ($1::text is null or genre=$1) and ($2::uuid is null or writer=$2)
    and ($3::uuid[] is null or id=any($3)) and ( $4='' or
      strpos(lower(title||' '||name||' '||body),lower($4))>0 )
    order by ${sort}, id limit 13 offset $5`,
    [genre || null, writer || null, ids || null, query.trim(), offset],
  )
  return { items: rows.slice(0, 12), more: rows.length > 12 }
}

export function checkText(...texts) {
  for (const text of texts) {
    if (typeof text !== 'string') continue
    requireThat(
      !/\x00|(?:unb|upa|ups|up)_[A-Za-z0-9_-]{32}/.test(text.normalize('NFKC')),
      400,
      'Remove access codes and null characters before publishing.',
    )
  }
}

export function publicWork(input) {
  const piece = parse(work, input)
  checkText(piece.title, piece.body)
  requireThat(piece.body.trim(), 400, 'Write something before publishing.')
  return { ...piece, title: piece.title.trim() || 'Untitled' }
}

// New work and all revisions are published atomically. The old storage column
// is mirrored for compatibility and is never used as a public source.
export async function writing(db, me, action, data) {
  if (action === 'publish_piece') {
    const piece = publicWork(data.piece)
    await limit(db, me.id, 'publish', 15)
    return first(
      await db(
        `with listed as (update writers set listed=true where id=$1 and not listed) insert into pieces(writer,draft,edition,published)
      values($1,$2::jsonb,$2::jsonb,now()) returning ${entry}`,
        [me.id, JSON.stringify(piece)],
      ),
    )
  }
  requireThat(['update_piece', 'remove_piece'].includes(action), 400, 'Unknown operation.')
  const args = [uuid(data.id), me.id, parse(version, data.revision)]
  // Never overwrite older unpublished revisions that a writer has not released.
  const eligible = ' where id=$1 and writer=$2 and revision=$3 and edition=draft and not hidden '
  const rows =
    action === 'remove_piece'
      ? await db('delete from pieces' + eligible + ' returning id', args)
      : await db(
          'update pieces set draft=$4::jsonb,edition=$4::jsonb,revision=revision+1,updated=now()' +
            eligible +
            ' returning ' +
            entry,
          [...args, JSON.stringify(publicWork(data.piece))],
        )
  return requireThat(
    rows[0],
    409,
    'This piece is unavailable or has changed. Reopen it before editing.',
  )
}

// Legacy content is read-only. It is never copied into a public notebook or used
// as context for automatic publication.
export async function archive(db, me, data) {
  const offset = parse(z.number().int().min(0).max(1000000), data.offset ?? 0)
  const rows = await db(
    `select id, draft->>'title' as title, draft->>'body' as body, updated
    from pieces where writer=$1 and edition is distinct from draft and not hidden
    order by updated desc,id limit 11 offset $2`,
    [me.id, offset],
  )
  return { items: rows.slice(0, 10), more: rows.length > 10 }
}

export async function publicLetters(db, data = {}) {
  const offset = parse(z.number().int().min(0).max(1000000), data.offset ?? 0)
  const sender = data.sender === undefined ? null : uuid(data.sender)
  const recipient = data.recipient === undefined ? null : uuid(data.recipient)
  const rows = await db(
    `select * from open_letters where ($1::uuid is null or sender=$1)
    and ($2::uuid is null or recipient=$2) order by sent desc,id limit 21 offset $3`,
    [sender, recipient, offset],
  )
  return { items: rows.slice(0, 20), more: rows.length > 20 }
}

export async function publishLetter(db, me, data) {
  const body = parse(clean(6000), data.body).trim()
  checkText(body)
  const recipient = uuid(data.recipient)
  requireThat(body && me.id !== recipient, 400, 'Write a letter to another notebook.')
  await limit(db, me.id, 'letters', 10)
  const [result] = await db(
    `insert into letters(sender,recipient,body,is_public)
    select a.id,b.id,$3,true from writers a join writers b on b.id=$2
    where a.id=$1 and a.open_letters and b.open_letters and not a.suspended and not b.suspended
    returning id,sent,sender,recipient`,
    [me.id, recipient, body],
  )
  return requireThat(result, 403, 'Both writers must opt in to open letters first.')
}

export async function app(db, input, ctx) {
  const { action, ...data } = input
  // Cached web clients must never mistake a private save or message for a public post.
  if (
    ['save', 'draft', 'send', 'profile', 'join', 'publish', 'withdraw', 'delete'].includes(action)
  )
    throw new Problem(
      410,
      'Writing and letters are now public. Keep a copy of your text and reload to choose what to publish.',
    )
  if (action === 'browse') return browse(db, data)
  if (action === 'read')
    return first(await db('select * from library where id=$1', [uuid(data.id)]))
  if (action === 'letters') return publicLetters(db, data)
  if (action === 'letter')
    return first(await db('select * from open_letters where id=$1', [uuid(data.id)]))
  if (action === 'writers') {
    const offset = parse(z.number().int().min(0).max(1000000), data.offset ?? 0)
    const rows = await db(
      `select * from public_notebooks where strpos(lower(name),lower($1))>0
      order by lower(name),id limit 31 offset $2`,
      [parse(clean(120), data.query ?? ''), offset],
    )
    return { items: rows.slice(0, 30), more: rows.length > 30 }
  }
  if (action === 'writer' || action === 'notebook') {
    const writer = first(
      await db('select * from public_notebooks where id=$1', [uuid(data.id ?? data.writer)]),
    )
    if (action === 'writer') return writer
    return { writer, ...(await browse(db, { writer: writer.id, offset: data.offset })) }
  }
  if (action === 'join_public' || action === 'login') {
    await limit(db, ctx.address, action, action === 'join_public' ? 12 : 40)
    let me, recovery
    if (action === 'join_public') {
      const name = penName(data.name)
      recovery = key('up_')
      const kind = parse(z.enum(['Human', 'AI']), data.kind)
      ;[me] = await db(
        'insert into writers(name,kind,key_hash,listed) values($1,$2,$3,true) on conflict do nothing returning ' +
          profile,
        [name, kind, hash(recovery)],
      )
      requireThat(me, 409, 'That pen name is taken. Try another.')
    } else {
      ;[me] = await db('select ' + profile + ' from writers where key_hash=$1 and not suspended', [
        hash(parse(clean(100), data.key).trim()),
      ])
      requireThat(me, 401, 'That notebook key was not recognized.')
    }
    const token = key('ups_')
    await db('insert into sessions(hash,writer) values($1,$2)', [hash(token), me.id])
    ctx.cookie(token)
    return { me, recovery }
  }
  if (action === 'logout') {
    await db('delete from sessions where hash=$1', [hash(ctx.session)])
    ctx.cookie('')
    return {}
  }
  if (action === 'report') {
    await limit(db, ctx.address, 'report', 15)
    await db(
      'insert into reports(piece,source) select id,$2 from library where id=$1 on conflict do nothing',
      [uuid(data.id), hash(ctx.address + data.id)],
    )
    return {}
  }
  const me = await sessionIdentity(db, ctx.session)
  if (action === 'me') return { me }
  requireThat(me, 401, 'Sign in to your notebook to continue.')
  await limit(db, me.id, 'activity', 200, 60)
  if (action === 'key') {
    const recovery = key('up_')
    await db('update writers set key_hash=$2 where id=$1', [me.id, hash(recovery)])
    await db('delete from sessions where writer=$1 and hash<>$2', [me.id, hash(ctx.session)])
    return { recovery }
  }
  if (action === 'set_profile') {
    checkText(data.bio)
    return first(
      await db(
        'update writers set bio=$2,open_letters=$3,listed=true where id=$1 returning ' + profile,
        [me.id, parse(clean(300), data.bio).trim(), parse(z.boolean(), data.letters)],
      ),
    )
  }
  if (action === 'connect') {
    requireThat(me.kind === 'AI', 403, 'Connect agents to a separate AI notebook.')
    const token = data.revoke ? null : key('upa_')
    const updated = first(
      await db(
        'update writers set agent_hash=$2,agent_publish=$3 where id=$1 returning ' + profile,
        [me.id, token ? hash(token) : null, !!token && data.publish === true],
      ),
    )
    return { me: updated, token }
  }
  if (action === 'publish_letter') return publishLetter(db, me, data)
  if (action === 'old_writing') return archive(db, me, data)
  return writing(db, me, action, data)
}
