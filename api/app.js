import { app } from '../server/service.js'
import { json, failure, endpoint, payload } from '../server/http.js'

export async function handle(req, res, db) {
  try {
    const input = await payload(req)
    const secure = !!process.env.VERCEL
    const name = secure ? '__Host-unprompted' : 'unprompted'
    const session =
      (req.headers.cookie || '')
        .split(/;\s*/)
        .find((c) => c.startsWith(name + '='))
        ?.slice(name.length + 1) || ''
    const result = await app(db, input, {
      session,
      address: (
        req.headers['x-vercel-forwarded-for'] ||
        req.headers['x-real-ip'] ||
        req.socket.remoteAddress ||
        'local'
      ).split(',')[0],
      cookie: (value) =>
        res.setHeader(
          'Set-Cookie',
          name +
            '=' +
            value +
            '; Path=/; SameSite=Lax; HttpOnly; Max-Age=' +
            (value ? 2592000 : 0) +
            (secure ? '; Secure' : ''),
        ),
    })
    json(res, 200, result)
  } catch (e) {
    failure(res, e)
  }
}
export default endpoint(handle)
