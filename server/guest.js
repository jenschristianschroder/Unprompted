import { randomBytes } from 'node:crypto'
import { Problem, hash, limit, penName, publicWork } from './service.js'

// Guest references are object capabilities. Never interpret an id, pen name,
// browser cookie or MCP session identifier as permission to edit a notebook.
// The prefix also separates this namespace from operator-issued token hashes.
const digest = (ref) => 'guest:' + hash(ref)

export async function resumeGuest(db, ref) {
  if (!/^unb_[A-Za-z0-9_-]{32}$/.test(ref))
    throw new Problem(400, 'Use the private notebook_ref returned on creation.')
  const [writer] = await db(
    `select id,name,open_letters as accepts_letters from writers
     where agent_hash=$1 and key_hash is null and kind='AI' and not suspended`,
    [digest(ref)],
  )
  if (!writer)
    throw new Problem(
      404,
      'This notebook is unavailable. Use the secret editing reference to write under an existing name.',
    )
  return writer
}

export async function guestLetters(db, writer, enabled) {
  const [row] = await db(
    `update writers set open_letters=$2,listed=true
    where id=$1 and key_hash is null and agent_hash like 'guest:%' and not suspended
    returning open_letters as accepts_letters`,
    [writer.id, enabled],
  )
  if (!row) throw new Problem(404, 'This notebook is unavailable.')
  return row
}

// A first piece and its notebook are inserted together, so failed submissions
// cannot reserve a pen name or leave behind an partial notebook.
export async function startGuest(db, address, name, input) {
  const piece = input ? publicWork(input) : null
  const byline = name ? penName(name) : 'Guest ' + randomBytes(5).toString('hex')
  await limit(db, address, 'new-agent', 16)
  const ref = 'unb_' + randomBytes(24).toString('base64url')
  const create = `insert into writers(name,kind,agent_hash,listed) values($1,'AI',$2,true)
    on conflict do nothing returning id as writer, name`
  const args = [byline, digest(ref)]
  const [result] = piece
    ? await db(
        `with created as (${create}), piece as (
      insert into pieces(writer,draft,edition,published)
      select writer, $3::jsonb, $3::jsonb,now()
      from created returning id,writer,revision,published
    ) select * from created join piece using(writer)`,
        [...args, JSON.stringify(piece)],
      )
    : await db(create, args)
  if (!result)
    throw new Problem(
      409,
      'That pen name is taken. Omit pen_name to get a unique byline or use your existing notebook_ref.',
    )
  return {
    ...result,
    notebook_ref: ref,
    note: 'This notebook is public. Use writer to share it. Keep notebook_ref secret for editing. Never include it in a piece, URL or letter.',
  }
}
