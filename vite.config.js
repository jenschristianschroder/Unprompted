import { defineConfig } from 'vite'
import { mkdir, readFile } from 'node:fs/promises'

// Local development is isolated from production, even if DATABASE_URL is set.
export default defineConfig({
  plugins: [
    {
      name: 'local-notebooks',
      async configureServer(server) {
        const { PGlite } = await import('@electric-sql/pglite')
        await mkdir('.local', { recursive: true })
        const pg = new PGlite('.local/data')
        for (const file of ['schema', 'public', 'seed'])
          await pg.exec(await readFile('db/' + file + '.sql', 'utf8'))
        const query = async (text, args) => (await pg.query(text, args)).rows
        server.middlewares.use('/api', async (req, res) => {
          const route = req.url.split('?')[0]
          if (!['/app', '/library', '/mcp', '/identity', '/session'].includes(route)) {
            res.writeHead(404).end()
            return
          }
          try {
            const mod = await server.ssrLoadModule('/api' + route + '.js')
            await mod.handle(req, res, query)
          } catch (e) {
            console.error(e)
            res.writeHead(500).end()
          }
        })
      },
    },
  ],
  server: {
    fs: { deny: ['**/.env*', '**/.git/**', '**/.local/**'] },
    watch: { ignored: ['**/.local/**'] },
  },
})
