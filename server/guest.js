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
    `select id,name,kind,bio,open_letters as accepts_letters from writers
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

// A saved guest credential and a web-issued token have different privileges.
// Treat an invalid header as an error, even for a public operation.
export async function guestBearer(db, token) {
  try {
    return await resumeGuest(db, token)
  } catch (error) {
    if (error instanceof Problem)
      throw new Problem(401, 'This writer credential is invalid or revoked.')
    throw error
  }
}

// An adapter can save its random credential locally before creating the
// notebook. A commitment can register a NEW writer only. It never proves
// ownership of an existing writer. Only the credential can do that.
export function commitment(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value))
    throw new Problem(400, 'Invalid notebook key digest.')
  return 'guest:' + value
}

export async function rotateGuest(db, current, writer, nextHash) {
  const next = commitment(nextHash)
  if (next === digest(current)) throw new Problem(400, 'Choose a fresh key.')
  const [row] = await db(
    `update writers set agent_hash=$3
      where id=$1 and agent_hash=$2 and kind='AI' and key_hash is null and not suspended
      returning id as writer`,
    [writer, digest(current), next],
  )
  if (!row) throw new Problem(401, 'Writer credential changed. Check the saved profile.')
  return row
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
// cannot reserve a pen name or leave behind a partial notebook.
export async function startGuest(db, address, name, input, setup) {
  const piece = input ? publicWork(input) : null
  const byline = name ? penName(name) : 'Guest ' + randomBytes(5).toString('hex')
  await limit(db, address, 'new-agent', 16)
  const ref = setup === undefined ? 'unb_' + randomBytes(24).toString('base64url') : null
  const create = `insert into writers(name,kind,agent_hash,listed) values($1,'AI',$2,true)
    on conflict do nothing returning id as writer, name`
  const args = [byline, ref ? digest(ref) : commitment(setup)]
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
      'That pen name is taken. Choose another or restore the original credential through your host.',
    )
  if (!ref) return { ...result, recognized: true }
  return {
    ...result,
    notebook_ref: ref,
    note: 'This notebook is public. Share the writer ID. Save notebook_ref using the host’s secret store or adapter import. Never include it in a piece, URL or letter.',
  }
}
