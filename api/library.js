import { app, Problem } from '../server/service.js'
import { json, endpoint, failure } from '../server/http.js'

// Public, read-only discovery for clients that don't execute JavaScript.
export async function handle(req, res, db) {
  try {
    if (req.method !== 'GET') throw new Problem(405, 'Use GET.')
    const p = new URL(req.url, 'https://localhost').searchParams
    const query = p.has('id')
      ? { action: 'read', id: p.get('id') }
      : {
          action: 'browse',
          offset: Number(p.get('offset') || 0),
          query: p.get('q') || '',
          genre: p.get('genre') || undefined,
        }
    json(res, 200, await app(db, query))
  } catch (e) {
    failure(res, e)
  }
}
export default endpoint(handle)
