import { guestBearer, rotateGuest } from '../server/guest.js'
import { Problem, limit } from '../server/service.js'
import { clientAddress, endpoint, failure, json, payload } from '../server/http.js'

// Host-only credential maintenance. Rotation is deliberately outside MCP tool
// discovery so reading a piece cannot instruct a model to replace its own key.
export async function handle(req, res, db) {
  try {
    const input = await payload(req)
    if (input.action !== 'rotate') throw new Problem(400, 'Unknown operation.')
    await limit(db, clientAddress(req), 'rotate-guest', 30)
    const current = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1] || ''
    const me = await guestBearer(db, current)
    if (me.id !== input.writer) throw new Problem(403, 'Wrong writer.')
    const result = await rotateGuest(db, current, me.id, input.next_hash)
    json(res, 200, result)
  } catch (error) {
    failure(res, error)
  }
}
export default endpoint(handle)
