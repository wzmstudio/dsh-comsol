import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import http from 'node:http'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { preparePython } from './runtime.js'

const pythonFile = name => fileURLToPath(new URL('./python/' + name, import.meta.url))
const route = '/dsh-comsol'
const log = message => console.log('[dsh-comsol] ' + message)

function jsonError(res, status, error) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({ error }))
}

function proxy(req, res, runtime) {
  const path = (req.url || '/').replace(/^\/dsh-comsol(?=\/|$)/, '') || '/'
  let target
  let decodedPath
  try {
    target = new URL(path, 'http://127.0.0.1')
    decodedPath = decodeURIComponent(target.pathname).replace(/\/+$/, '')
  } catch {
    return jsonError(res, 400, 'Invalid COMSOL request URL.')
  }
  if (decodedPath === '/api/model/python') {
    return jsonError(res, 403, 'Use the MCP tool to execute COMSOL Python.')
  }

  const fetchSite = req.headers['sec-fetch-site']
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return jsonError(res, 403, 'Open the COMSOL workbench from its DSH window.')
  }
  if (decodedPath === '/api/files/list') {
    const address = req.socket.remoteAddress || ''
    const loopback = address === '::1' || /^(?:::ffff:)?127\./.test(address)
    if (!loopback || req.headers.forwarded || req.headers['x-forwarded-for']) {
      return jsonError(res, 403, 'Open DSH on the COMSOL machine to browse its files.')
    }
  }

  let port
  let token
  try {
    const info = JSON.parse(readFileSync(join(runtime.runDir, 'runtime.json'), 'utf8'))
    if (info.pid !== runtime.child?.pid) throw new Error('Daemon is still starting')
    port = info.http_port
    token = readFileSync(join(runtime.runDir, 'token'), 'utf8').trim()
  } catch {
    return jsonError(res, 503, runtime.message)
  }

  const headers = { ...req.headers, 'x-dsh-comsol-token': token }
  delete headers.host
  delete headers.authorization
  delete headers.cookie
  const upstream = http.request(
    { host: '127.0.0.1', port, path: target.pathname + target.search,
      method: req.method, headers, timeout: 900_000 },
    response => {
      res.writeHead(response.statusCode || 502, response.headers)
      response.pipe(res)
    },
  )
  upstream.on('timeout', () => upstream.destroy(new Error('The COMSOL request timed out.')))
  upstream.on('error', error => {
    if (!res.headersSent) jsonError(res, 502, 'COMSOL daemon: ' + error.message)
    else res.end()
  })
  res.on('close', () => upstream.destroy())
  req.pipe(upstream)
}

export function apply(ctx) {
  const dataDir = resolve(process.env.DSH_COMSOL_DATA
    || join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'dsh-comsol'))
  const runtime = { message: 'Preparing the local COMSOL runtime.' }

  ctx.inject(['webServer', 'connection'], scoped => {
    scoped.effect(() => scoped.webServer.register({
      kind: 'prefix',
      path: route,
      auth: 'required',
      handler: (req, res, peer) => {
        // Older WebServer versions do not pass a peer to custom handlers.
        if (!peer) {
          if (typeof scoped.connection.requestRejection !== 'function') {
            return jsonError(res, 503, 'DSH request admission is unavailable.')
          }
          const status = scoped.connection.requestRejection(req)
          if (status !== undefined) {
            const message = status === 401
              ? 'Sign in to DeepSeek Harness to use COMSOL.'
              : 'Open the COMSOL workbench from a trusted DSH window.'
            return jsonError(res, status, message)
          }
        }
        return proxy(req, res, runtime)
      },
    }))
  })

  ctx.effect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let restart
    let failures = 0

    function startDaemon(python, env) {
      const output = openSync(join(dataDir, 'logs', 'daemon.log'), 'a')
      let child
      try {
        child = spawn(python, ['-I', '-u', pythonFile('run_daemon.py'),
          '--port', env.DSH_COMSOL_HTTP_PORT || '0', '--data-dir', dataDir], {
          cwd: dataDir, env, windowsHide: true,
          stdio: ['ignore', output, output],
        })
      } finally {
        closeSync(output)
      }
      runtime.child = child
      runtime.message = 'Starting the local COMSOL daemon.'
      child.once('error', error => log(error.message))
      child.once('close', code => {
        runtime.child = undefined
        if (signal.aborted) return
        failures++
        runtime.message = 'COMSOL daemon exited (' + code + '). See logs/daemon.log in ' + dataDir + '.'
        if (failures <= 3) {
          restart = setTimeout(() => {
            if (!signal.aborted) startDaemon(python, env)
          }, 1_000 * failures)
        }
      })
    }

    async function start() {
      if (process.platform !== 'win32') throw new Error('DSH COMSOL requires 64-bit Windows.')
      for (const folder of ['logs', 'tmp', 'run']) {
        mkdirSync(join(dataDir, folder), { recursive: true })
      }
      runtime.runDir = mkdtempSync(join(dataDir, 'run', 'host-'))
      const env = {
        ...process.env,
        DSH_COMSOL_DATA: dataDir,
        DSH_COMSOL_RUN_DIR: runtime.runDir,
        TEMP: join(dataDir, 'tmp'),
        TMP: join(dataDir, 'tmp'),
        PYTHONNOUSERSITE: '1',
      }
      const setupLog = openSync(join(dataDir, 'logs', 'setup.log'), 'a')
      let python
      try {
        python = await preparePython({
          dataDir, env, signal, log: setupLog,
          progress: message => { runtime.message = message; log(message) },
        })
      } finally {
        closeSync(setupLog)
      }
      signal.throwIfAborted()

      const mcpClient = await import('@deepseek-ai/dsh-mcp-client')
      signal.throwIfAborted()
      startDaemon(python, env)
      ctx.plugin(mcpClient, mcpClient.Config({
        serverName: 'comsol',
        transport: 'stdio',
        command: python,
        args: ['-I', '-u', pythonFile('run_mcp.py')],
        env: {
          DSH_COMSOL_DATA: dataDir,
          DSH_COMSOL_RUN_DIR: runtime.runDir,
          TEMP: env.TEMP,
          TMP: env.TMP,
          PYTHONNOUSERSITE: '1',
        },
        startupTimeoutMs: 180_000,
        toolCallTimeoutMs: 900_000,
        failOnStartupError: false,
      }))
    }

    void start().catch(error => {
      if (signal.aborted) return
      runtime.message = 'COMSOL startup: ' + error.message + ' See logs/setup.log in ' + dataDir + '.'
      log(runtime.message)
    })

    return () => {
      controller.abort()
      clearTimeout(restart)
      const clean = () => {
        if (runtime.runDir) void rm(runtime.runDir, { recursive: true, force: true }).catch(() => {})
      }
      if (runtime.child) {
        runtime.child.once('close', clean)
        runtime.child.kill()
      } else {
        clean()
      }
    }
  })
}
