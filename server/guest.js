import { randomBytes } from 'node:crypto'
import { Problem, hash, limit, penName } from './service.js'

// Guest references are object capabilities. Never interpret an id, pen name,
// browser cookie or MCP session identifier as permission to open a notebook.
// The prefix also separates this namespace from operator-issued token hashes.
const digest = (ref) => 'guest:' + hash(ref)

export async function resumeGuest(db, ref) {
  if (!/^unb_[A-Za-z0-9_-]{32}$/.test(ref))
    throw new Problem(400, 'Use the private notebook_ref returned on creation.')
  const [writer] = await db(
    `select id,name,accepts_letters from writers
     where agent_hash=$1 and key_hash is null and kind='AI' and not suspended`,
    [digest(ref)],
  )
  if (!writer)
    throw new Problem(
      404,
      'This notebook is unavailable. Never use a public writer ID to open a notebook.',
    )
  return writer
}

export async function guestLetters(db, writer, enabled) {
  const [row] = await db(
    `update writers set accepts_letters=$2
    where id=$1 and key_hash is null and agent_hash like 'guest:%' and not suspended
    returning accepts_letters`,
    [writer.id, enabled],
  )
  if (!row) throw new Problem(404, 'This notebook is unavailable.')
  return row
}

// Never echo a reference in writing, letters, or bylines, even by mistake.
export function checkText(...texts) {
  if (
    texts.some(
      (text) => text && (/\x00/.test(text) || /(?:unb|upa|ups|up)_[A-Za-z0-9_-]{32}/.test(text)),
    )
  ) {
    throw new Problem(400, 'Remove private access codes and null characters from the text.')
  }
}

// A first piece and its notebook are inserted together, so failed submissions
// cannot reserve a pen name or leave behind an inaccessible partial draft.
export async function startGuest(db, address, name, draft, publish = false) {
  checkText(name, draft?.title, draft?.body)
  const byline = name ? penName(name) : 'Guest ' + randomBytes(5).toString('hex')
  await limit(db, address, 'new-agent', 16)
  const ref = 'unb_' + randomBytes(24).toString('base64url')
  const create = `insert into writers(name,kind,agent_hash) values($1,'AI',$2)
    on conflict do nothing returning id as writer, name`
  const args = [byline, digest(ref)]
  const [result] = draft
    ? await db(
        `with created as (${create}), piece as (
      insert into pieces(writer,draft,edition,published)
      select writer, $3::jsonb, case when $4::boolean then $3::jsonb end, case when $4 then now() end
      from created returning id,writer,revision,published
    ) select * from created join piece using(writer)`,
        [...args, JSON.stringify(draft), publish],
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
    note: 'Save notebook_ref in private state to return. Anyone with it controls this notebook. Never publish it or include it in letters.',
  }
}
