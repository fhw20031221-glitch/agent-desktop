const { spawn } = require('child_process')
const http = require('http')
const path = require('path')

const IDE_DIR = path.resolve(__dirname, '..')
const BIN_DIR = path.join(IDE_DIR, 'node_modules', '.bin')
const VITE_URL = 'http://127.0.0.1:5173/'

function resolveBin(name) {
  if (process.platform === 'win32') {
    return path.join(BIN_DIR, `${name}.cmd`)
  }
  return path.join(BIN_DIR, name)
}

function createChild(command, args, extraEnv = {}) {
  return spawn(command, args, {
    cwd: IDE_DIR,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    windowsHide: false,
    env: {
      ...process.env,
      ...extraEnv,
    },
  })
}

function waitForUrl(url, timeoutMs = 30000) {
  const startedAt = Date.now()

  return new Promise((resolve, reject) => {
    function probe() {
      const req = http.get(url, (res) => {
        res.resume()
        resolve()
      })

      req.on('error', () => {
        if (Date.now() - startedAt >= timeoutMs) {
          reject(new Error(`等待开发服务器超时: ${url}`))
          return
        }
        setTimeout(probe, 500)
      })

      req.setTimeout(2000, () => {
        req.destroy(new Error('timeout'))
      })
    }

    probe()
  })
}

function killProcessTree(pid) {
  if (!pid || process.platform !== 'win32') return
  const killer = spawn('taskkill', ['/pid', String(pid), '/t', '/f'], {
    stdio: 'ignore',
    windowsHide: true,
  })
  killer.on('error', () => {})
}

async function main() {
  const viteCommand = resolveBin('vite')
  const electronCommand = resolveBin('electron')
  const vite = createChild(viteCommand, ['--host', '127.0.0.1'])
  let electron = null
  let cleaningUp = false

  function cleanup(exitCode = 0) {
    if (cleaningUp) return
    cleaningUp = true
    if (electron?.pid) killProcessTree(electron.pid)
    if (vite?.pid) killProcessTree(vite.pid)
    setTimeout(() => process.exit(exitCode), 200)
  }

  vite.on('exit', (code) => {
    if (cleaningUp) return
    cleanup(code ?? 0)
  })

  process.on('SIGINT', () => cleanup(130))
  process.on('SIGTERM', () => cleanup(143))

  try {
    await waitForUrl(VITE_URL)
    electron = createChild(electronCommand, ['.'])
    electron.on('exit', (code) => {
      if (cleaningUp) return
      cleanup(code ?? 0)
    })
  } catch (err) {
    console.error(`[desktop:dev] ${err.message}`)
    cleanup(1)
  }
}

main().catch((err) => {
  console.error(`[desktop:dev] ${err.stack || err.message}`)
  process.exit(1)
})
