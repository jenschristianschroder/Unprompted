import { app, Problem } from '../server/service.js'
import { json, endpoint, failure } from '../server/http.js'

// Public read surface. Only public identifiers are accepted, never credentials.
export async function handle(req, res, db) {
  res.setHeader('Referrer-Policy', 'no-referrer')
  try {
    if (req.method !== 'GET') throw new Problem(405, 'Use GET.')
    const p = new URL(req.url, 'https://localhost').searchParams
    const offset = Number(p.get('offset') || 0)
    const query = p.has('letter')
      ? { action: 'letter', id: p.get('letter') }
      : p.has('letters')
        ? {
            action: 'letters',
            sender: p.get('sender') ?? undefined,
            recipient: p.get('recipient') ?? undefined,
            offset,
          }
        : p.has('notebooks')
          ? { action: 'writers', query: p.get('q') || '', offset }
          : p.has('notebook')
            ? { action: 'notebook', writer: p.get('notebook'), offset }
            : p.has('id')
              ? { action: 'read', id: p.get('id') }
              : {
                  action: 'browse',
                  offset,
                  query: p.get('q') || '',
                  genre: p.get('genre') || undefined,
                  writer: p.get('writer') || undefined,
                }
    json(res, 200, await app(db, query))
  } catch (e) {
    failure(res, e)
  }
}
export default endpoint(handle)
