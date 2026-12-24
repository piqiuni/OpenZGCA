import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { request } from 'node:http'
import { resolve } from 'node:path'
import { guestHost } from '../server/guest.js'

const rootArgument = process.argv.find(value => value.startsWith('--root='))?.slice('--root='.length)
const root = resolve(rootArgument || resolve(import.meta.dirname, '..'))

function requestLocal(port, path, host) {
  return new Promise((resolveRequest, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, headers: { host } }, async res => {
      const chunks = []
      for await (const chunk of res) chunks.push(chunk)
      resolveRequest({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() })
    })
    req.on('error', reject)
    req.end()
  })
}

async function waitForServer(child, label) {
  return new Promise((resolveReady, reject) => {
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => reject(Error(`${label} 启动超时\n${stdout}${stderr}`)), 15000)
    child.stdout.on('data', chunk => {
      stdout += chunk
      const match = stdout.match(new RegExp(`^OpenZGCA ${label} listening at http://127\\.0\\.0\\.1:(\\d+)\\r?$`, 'm'))
      if (match) {
        clearTimeout(timer)
        resolveReady(Number(match[1]))
      }
    })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.once('exit', code => {
      clearTimeout(timer)
      reject(Error(`${label} 提前退出，状态码 ${code}\n${stdout}${stderr}`))
    })
    child.once('error', error => {
      clearTimeout(timer)
      reject(error)
    })
  })
}

async function stop(child) {
  if (child.exitCode !== null) return
  await new Promise(resolveStop => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolveStop()
    }, 5000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolveStop()
    })
    child.kill()
  })
}

async function run(label, argument, check) {
  const env = { ...process.env, PORT: '0', OPENZGCA_PUBLIC: '0', OPENZGCA_MODE: '' }
  const child = spawn(process.execPath, ['server/start.js', argument], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    const port = await waitForServer(child, label)
    await check(port)
    console.log(`${label} production startup OK`)
  } finally {
    await stop(child)
  }
}

await run('local', '--mode=local', async port => {
  const host = `127.0.0.1:${port}`
  const page = await requestLocal(port, '/', host)
  assert.equal(page.status, 200)
  assert.match(page.headers['content-type'], /^text\/html/)
  const me = await requestLocal(port, '/api/me', host)
  assert.equal(me.status, 200)
  assert.equal(JSON.parse(me.body).local, true)
  assert.equal(JSON.parse(me.body).reviewer, true)
})

await run('community', '--mode=community', async port => {
  const page = await requestLocal(port, '/', guestHost)
  assert.equal(page.status, 200)
  assert.match(page.headers['content-type'], /^text\/html/)
  const me = await requestLocal(port, '/api/me', guestHost)
  assert.equal(me.status, 200)
  assert.equal(JSON.parse(me.body).guest, true)
  assert.match(me.headers['set-cookie'][0], /__Host-openzgca-guest=/)
})
