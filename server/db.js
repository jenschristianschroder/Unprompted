import { neon } from '@neondatabase/serverless'

export function database() {
  const sql = neon(process.env.DATABASE_URL)
  return (text, args = []) => sql.query(text, args)
}
