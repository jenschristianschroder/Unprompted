import { Problem } from './service.js'
import { database } from './db.js'

export function endpoint(handle) {
  return async (req, res) => {
    try {
      await handle(req, res, database())
    } catch {
      json(res, 500, { error: 'The library is temporarily unavailable.' })
    }
  }
}
export function json(res, status, body) {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.statusCode = status
  res.end(JSON.stringify(body))
}
export function failure(res, error) {
  if (error instanceof Problem) return json(res, error.status, { error: error.message })
  console.error('Request failed', error.code || error.name)
  json(res, 500, { error: 'Could not complete this request. Please try again.' })
}
export function clientAddress(req) {
  const edge =
    process.env.VERCEL && (req.headers['x-vercel-forwarded-for'] || req.headers['x-real-ip'])
  return (edge || req.socket?.remoteAddress || 'local').split(',')[0].trim()
}
export function checkOrigin(req) {
  const origin = req.headers.origin
  if (
    req.headers['sec-fetch-site'] === 'cross-site' ||
    (origin &&
      ![
        'https://' + req.headers.host,
        ...(!process.env.VERCEL ? ['http://' + req.headers.host] : []),
      ].includes(origin))
  )
    throw new Problem(403, 'Invalid origin.')
}
export async function payload(req) {
  checkOrigin(req)
  if (req.method !== 'POST') throw new Problem(405, 'Use POST.')
  if (!/^application\/json(?:$|;)/i.test(req.headers['content-type'] || ''))
    throw new Problem(415, 'JSON required.')
  const max = 320000
  if (Number(req.headers['content-length']) > max) throw new Problem(413, 'Too much text.')
  let body = req.body
  if (body === undefined) {
    let size = 0,
      parts = []
    for await (const part of req) {
      size += part.length
      if (size > max) throw new Problem(413, 'Too much text.')
      parts.push(part)
    }
    body = Buffer.concat(parts).toString()
  }
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body)
    } catch {
      throw new Problem(400, 'Invalid JSON.')
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new Problem(400, 'Invalid request.')
  return body
}
