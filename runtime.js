import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const requirements = fileURLToPath(new URL('./python/requirements.txt', import.meta.url))
const pythonRelease = '20261201'
const pythonVersion = '3.12.16'
const archiveUrl = 'https://github.com/astral-sh/python-build-standalone/releases/download/'
  + pythonRelease + '/cpython-' + pythonVersion + '%2B' + pythonRelease
  + '-x86_64-pc-windows-msvc-install_only.tar.gz'
const archiveSha256 = '67d952ecde2c1e0b8d1ccc2912944e44399a7b6d67e5d23184d63c8ae6e8f4fa'

function run(command, args, { cwd, env, signal, log }) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd, env, signal, windowsHide: true,
      stdio: ['ignore', log, log],
    })
    child.once('error', reject)
    child.once('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(command + ' exited with code ' + code))
    })
  })
}

async function checksum(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

export async function preparePython({ dataDir, env, signal, log, progress }) {
  if (env.DSH_COMSOL_PYTHON) {
    const python = resolve(env.DSH_COMSOL_PYTHON)
    if (!existsSync(python)) throw new Error('Python executable not found: ' + python)
    return python
  }

  const cache = join(dataDir, 'runtime')
  const digest = createHash('sha256').update(await readFile(requirements)).digest('hex')
  const destination = join(cache, pythonRelease + '-' + digest.slice(0, 12))
  const executable = join(destination, 'python.exe')
  if (existsSync(executable)) return executable

  await mkdir(cache, { recursive: true })
  const staging = await mkdtemp(join(cache, 'setup-'))
  try {
    progress('Downloading Python ' + pythonVersion + ' for first launch.')
    const archive = join(staging, 'python.tgz')
    const downloadSignal = AbortSignal.any([signal, AbortSignal.timeout(300_000)])
    const response = await fetch(archiveUrl, { signal: downloadSignal })
    if (!response.ok || !response.body) {
      throw new Error('Could not download the Python runtime (HTTP ' + response.status + ').')
    }
    await pipeline(Readable.fromWeb(response.body), createWriteStream(archive), { signal: downloadSignal })
    if (await checksum(archive) !== archiveSha256) {
      throw new Error('The downloaded Python archive failed its SHA-256 check.')
    }

    const options = { cwd: staging, env, signal, log }
    const tar = join(env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    await run(tar, ['-xzf', archive, '-C', staging], options)
    const pythonDir = join(staging, 'python')
    const python = join(pythonDir, 'python.exe')
    progress('Installing Python dependencies for COMSOL and MCP.')
    await run(python, ['-I', '-m', 'pip', 'install', '--disable-pip-version-check',
      '--no-input', '--only-binary=:all:', '-r', requirements], options)
    try {
      await rename(pythonDir, destination)
    } catch (error) {
      // A different DSH profile may have installed the same runtime in parallel.
      if (!existsSync(executable)) throw error
    }
    return executable
  } finally {
    await rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}
