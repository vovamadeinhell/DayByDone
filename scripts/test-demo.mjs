import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { preview } from 'vite'

// Test the built demo under the same subpath as GitHub Pages.
const app = await preview({
  base: '/DayByDone/',
  preview: { host: '127.0.0.1', port: 0, open: false },
})
try {
  const { port } = app.httpServer.address()
  for (const suite of ['browser', 'journal', 'journey', 'analytics', 'tabs']) {
    const proc = spawn(process.execPath, ['tests/' + suite + '.mjs'], {
      stdio: 'inherit',
      env: { ...process.env, DAYBYDONE_URL: 'http://127.0.0.1:' + port + '/DayByDone/' },
    })
    const [status] = await once(proc, 'exit')
    if (status !== 0) throw Error('Failed demo suite ' + suite)
  }
} finally {
  await app.close()
}
