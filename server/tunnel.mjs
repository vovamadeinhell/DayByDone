import { spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { createHash, randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

export function isTunnelUrl(url) {
  return (
    typeof url === 'string' &&
    /^https:\/\/(?:[a-z0-9-]+\.trycloudflare\.com|[a-z0-9-]+\.app\.lhr\.life)\/?$/.test(url)
  )
}

export function registeredOrigin(line) {
  try {
    const event = JSON.parse(line)
    const address = event.data?.address
    if (event.type !== 'run.localhost.tunnel.registered' || typeof address !== 'string') return
    if (/^[a-z0-9-]+\.app\.lhr\.life$/.test(address)) return 'https://' + address
  } catch {
    // Ignore banners. Never log tunnel events or request headers.
  }
}

export function localhostTunnel(port, signal, onExit) {
  // Isolate this connection from the user's SSH configuration, keys and agent.
  const knownHosts = fileURLToPath(new URL('./localhost.run.known_hosts', import.meta.url))
  const options = [
    'BatchMode=yes',
    'IdentityAgent=none',
    'IdentityFile=none',
    'PubkeyAuthentication=no',
    'ForwardAgent=no',
    'HostKeyAlgorithms=ssh-ed25519',
    'StrictHostKeyChecking=yes',
    'GlobalKnownHostsFile=/dev/null',
    'UserKnownHostsFile="' + knownHosts + '"',
    'ConnectTimeout=12',
    'ExitOnForwardFailure=yes',
    'ServerAliveInterval=25',
    'ServerAliveCountMax=3',
  ]
  const child = spawn(
    '/usr/bin/ssh',
    [
      '-F',
      '/dev/null',
      '-T',
      ...options.flatMap((option) => ['-o', option]),
      '-R',
      '80:127.0.0.1:' + port,
      'nokey@localhost.run',
      '--',
      '--output',
      'json',
    ],
    { env: { PATH: '/usr/bin:/bin' }, stdio: ['ignore', 'pipe', 'ignore'] },
  )
  const stop = () => {
    if (child.exitCode === null && !child.killed) child.kill('SIGTERM')
  }
  const address = new Promise((resolve, reject) => {
    let active
    const timer = setTimeout(() => {
      reject(Error('TUNNEL_SSH'))
      stop()
    }, 25000)
    const cancel = () => {
      clearTimeout(timer)
      stop()
      reject(Error('STOPPED'))
    }
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    createInterface({ input: child.stdout }).on('line', (line) => {
      const origin = registeredOrigin(line)
      if (!origin) return
      if (active && active !== origin) return stop()
      clearTimeout(timer)
      active = origin
      resolve(origin)
    })
    const closed = () => {
      clearTimeout(timer)
      if (signal.aborted) return
      if (active) onExit()
      else reject(Error('TUNNEL_SSH'))
    }
    child.once('error', closed)
    child.once('exit', closed)
  })
  return { address, stop }
}

export function quickTunnel(port, signal, onExit) {
  // Inherit no bot credentials. Only the dedicated loopback HTTP listener is exposed.
  const child = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:' + port], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, TUNNEL_TRANSPORT_PROTOCOL: 'http2' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let published = false
  const stop = () => {
    if (child.exitCode === null && !child.killed) child.kill('SIGTERM')
  }
  const address = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(Error('TUNNEL_TIMEOUT'))
      stop()
    }, 45000)
    const cancel = () => {
      clearTimeout(timer)
      stop()
      reject(Error('STOPPED'))
    }
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    let log = ''
    function capture(buffer) {
      const text = buffer.toString()
      log = (log + text).slice(-5000)
      const url = log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i)?.[0]
      if (url && !published) {
        published = true
        clearTimeout(timer)
        resolve(url)
      }
      // Some diagnostics include headers or query strings. Never print the raw logs.
      if (/edge discovery: error looking up Cloudflare edge IPs/i.test(text)) {
        console.warn('Нет ответа DNS для серверов Cloudflare. Проверь доступ к DNS и порту 7844.')
      } else if (!published && /ERR |error=/.test(text)) {
        if (/lookup |no such host/.test(text)) console.warn('Cloudflare не удалось разрешить DNS-имя.')
        else if (/timed out|deadline exceeded/.test(text)) console.warn('Cloudflare не ответил вовремя.')
        else if (/429|too many requests/i.test(text)) console.warn('Cloudflare ограничил частоту запуска.')
        else if (/certificate/i.test(text)) console.warn('Ошибка проверки сертификата Cloudflare.')
      }
    }
    child.stdout.on('data', capture)
    child.stderr.on('data', capture)
    child.once('error', () => {
      clearTimeout(timer)
      reject(Error('TUNNEL_MISSING'))
    })
    child.once('exit', () => {
      clearTimeout(timer)
      if (signal.aborted) return
      if (!published) reject(Error('TUNNEL_FAILED'))
      else onExit()
    })
  })
  return { address, stop }
}

export async function checkPublicSite(origin, html, signal) {
  const deadline = Date.now() + 65000
  const quick = html.match(/id="quick-start" src="\.\/assets\/start-([0-9a-f]{16})\.js"/)?.[1]
  const full = html.match(/data-sha256="([a-f0-9]{64})" src="\.\/assets\/([a-zA-Z0-9_-]+\.js)"/)
  if (!quick && !full) throw Error('BUILD')
  const start = quick || full[1]
  const scriptName = quick ? 'start-' + quick + '.js' : full[2]
  let code = 0
  while (Date.now() < deadline && !signal.aborted) {
    try {
      const response = await fetch(origin + '/?check=' + randomUUID(), {
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(5500)]),
      })
      code = response.status
      if (response.ok && (await response.text()) === html) {
        const [script, denied] = await Promise.all([
          fetch(origin + '/assets/' + scriptName, {
            redirect: 'error',
            signal: AbortSignal.any([signal, AbortSignal.timeout(11000)]),
          }),
          fetch(origin + '/api/openDiary', {
            method: 'POST',
            redirect: 'error',
            headers: { Origin: origin, 'content-type': 'application/json' },
            body: '{}',
            signal: AbortSignal.any([signal, AbortSignal.timeout(5500)]),
          }),
        ])
        const validScript =
          script.ok &&
          createHash('sha256')
            .update(await script.text())
            .digest('hex')
            .startsWith(start)
        if (validScript && denied.status === 401) return
        code = validScript ? denied.status : script.status
      }
    } catch {}
    if (!signal.aborted) await wait(2000, undefined, { signal }).catch(() => {})
  }
  if (signal.aborted) throw Error('STOPPED')
  if (!signal.aborted) console.warn('Проверка публичного адреса не прошла. HTTP ' + (code || 'недоступен'))
  throw Error('TUNNEL_UNREACHABLE')
}
