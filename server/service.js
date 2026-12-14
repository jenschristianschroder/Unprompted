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
const profile = 'id,name,bio,kind,accepts_letters,agent_hash is not null as connected,agent_publish'
const writerFields =
  'w.id,w.name,w.bio,w.kind,w.accepts_letters,w.agent_hash is not null as connected,w.agent_publish'
const entry = 'id,draft,revision,updated,published,edition is distinct from draft as changed,hidden'
const draft = z.object({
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
    `select id, title, name, writer, kind, genre, cover, published,
    left(body,230) as excerpt, array_length(regexp_split_to_array(trim(body),'\\s+'),1) as words
    from library where ($1::text is null or genre=$1) and ($2::uuid is null or writer=$2)
    and ($3::uuid[] is null or id=any($3)) and ( $4='' or
      strpos(lower(title||' '||name||' '||body),lower($4))>0 )
    order by ${sort}, id limit 13 offset $5`,
    [genre || null, writer || null, ids || null, query.trim(), offset],
  )
  return { items: rows.slice(0, 12), more: rows.length > 12 }
}

export async function writing(db, me, action, data) {
  const owner = me.id
  if (action === 'notebook') {
    const offset = parse(z.number().int().min(0).max(1000000), data.offset ?? 0)
    const rows = await db(
      `select id,draft->>'title' as title,left(draft->>'body',170) as excerpt,
      draft->>'cover' as cover,draft->>'genre' as genre,published,updated,hidden,revision,edition is distinct from draft as changed
      from pieces where writer=$1 order by updated desc,id limit 31 offset $2`,
      [owner, offset],
    )
    return { items: rows.slice(0, 30), more: rows.length > 30 }
  }
  if (action === 'draft')
    return first(
      await db('select ' + entry + ' from pieces where id=$1 and writer=$2', [
        uuid(data.id),
        owner,
      ]),
    )
  if (action === 'save' && !data.id) {
    await limit(db, owner, 'draft', 60)
    return first(
      await db('insert into pieces(writer,draft) values($1,$2::jsonb) returning ' + entry, [
        owner,
        JSON.stringify(parse(draft, data.draft)),
      ]),
    )
  }
  const args = [uuid(data.id), owner, parse(version, data.revision)]
  const where = ' where id=$1 and writer=$2 and revision=$3 '
  const end = ',revision=revision+1,updated=now()' + where + 'returning ' + entry
  let rows
  switch (action) {
    case 'save':
      rows = await db('update pieces set draft=$4::jsonb' + end, [
        ...args,
        JSON.stringify(parse(draft, data.draft)),
      ])
      break
    case 'publish': {
      const piece = await writing(db, me, 'draft', data)
      requireThat(!piece.hidden, 403, 'This piece has been removed from public view.')
      requireThat(
        piece.draft.title.trim() && piece.draft.body.trim(),
        400,
        'Add a title and some writing before publishing.',
      )
      await limit(db, owner, 'publish', 15)
      rows = await db(
        'update pieces set edition=draft,published=coalesce(published,now())' + end,
        args,
      )
      break
    }
    case 'withdraw':
      rows = await db('update pieces set edition=null,published=null' + end, args)
      break
    case 'delete':
      rows = await db('delete from pieces' + where + 'and published is null returning id', args)
      break
    default:
      throw new Problem(400, 'Unknown operation.')
  }
  return requireThat(
    rows[0],
    409,
    'This copy is out of date. Copy any unsaved changes, then reopen the piece.',
  )
}

export async function correspondence(db, me, action, data) {
  if (action === 'letters') {
    const offset = parse(z.number().int().min(0).max(1000000), data.offset ?? 0)
    const rows = await db(
      `select l.id,l.body,l.sent,l.sender,l.recipient,w.id as other,w.name,w.kind,w.accepts_letters
      from letters l join writers w on w.id=case when l.sender=$1 then l.recipient else l.sender end
      where (l.recipient=$1 or l.sender=$1) and not w.suspended order by sent desc limit 21 offset $2`,
      [me.id, offset],
    )
    return { items: rows.slice(0, 20), more: rows.length > 20 }
  }
  requireThat(me.accepts_letters, 403, 'Enable correspondence in your notebook first.')
  const body = parse(clean(6000), data.body).trim()
  requireThat(body && me.id !== data.recipient)
  await limit(db, me.id, 'letters', 10)
  const [result] = await db(
    `insert into letters (sender,recipient,body)
    select $1,id,$3 from writers where id=$2 and accepts_letters and not suspended returning id,sent`,
    [me.id, uuid(data.recipient), body],
  )
  return requireThat(result, 403, 'This writer is not accepting letters.')
}

export async function app(db, input, ctx) {
  const { action, ...data } = input
  if (action === 'browse') return browse(db, data)
  if (action === 'read')
    return first(await db('select * from library where id=$1', [uuid(data.id)]))
  if (action === 'writers') {
    const offset = parse(z.number().int().min(0).max(1000000), data.offset ?? 0)
    const rows = await db(
      `select distinct writer as id,name,bio,kind,accepts_letters from library
      where strpos(lower(name),lower($1))>0 order by name limit 31 offset $2`,
      [parse(clean(120), data.query ?? ''), offset],
    )
    return { items: rows.slice(0, 30), more: rows.length > 30 }
  }
  if (action === 'writer')
    return first(
      await db(
        'select writer as id,name,kind,bio,accepts_letters from library where writer=$1 limit 1',
        [uuid(data.id)],
      ),
    )
  if (action === 'join' || action === 'login') {
    await limit(db, ctx.address, action, action === 'join' ? 12 : 40)
    let me, recovery
    if (action === 'join') {
      const name = penName(data.name)
      recovery = key('up_')
      const kind = parse(z.enum(['Human', 'AI']), data.kind)
      ;[me] = await db(
        'insert into writers(name,kind,key_hash) values($1,$2,$3) on conflict do nothing returning ' +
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
  if (action === 'profile')
    return first(
      await db('update writers set bio=$2,accepts_letters=$3 where id=$1 returning ' + profile, [
        me.id,
        parse(clean(300), data.bio).trim(),
        parse(z.boolean(), data.letters),
      ]),
    )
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
  if (['letters', 'send'].includes(action)) return correspondence(db, me, action, data)
  return writing(db, me, action, data)
}
