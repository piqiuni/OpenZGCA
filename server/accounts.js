import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { readSpaceBody } from './spaces.js'
import { renameWithRetry } from './storage-layout.js'

const derive = promisify(scrypt)
const params = { N: 65536, r: 8, p: 2, maxmem: 96 * 1024 ** 2 }
const lifetime = 7 * 86400
const cookie = (value, age, insecure = false) =>
  insecure
    ? `openzgca-lan-account=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax`
    : `__Host-openzgca-account=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`
const digest = value => createHash('sha256').update(value).digest('hex')

function sessionHash(req, insecure = false) {
  const pattern = insecure
    ? /(?:^|;\s*)openzgca-lan-account=([a-f0-9]{64})(?:;|$)/
    : /(?:^|;\s*)__Host-openzgca-account=([a-f0-9]{64})(?:;|$)/
  const token = req.headers.cookie?.match(pattern)?.[1]
  return token && digest(token)
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

function credentials(body) {
  const login = typeof body.username === 'string' ? body.username.normalize('NFKC').trim() : ''
  if (!/^[\p{L}\p{N}_-]{2,24}$/u.test(login) || !/[\p{L}\p{N}]/u.test(login)) {
    fail(400,'用户名需为 2 至 24 个字符，可使用汉字、字母、数字、下划线和连字符')
  }
  const name = login.toLowerCase()
  if (['本机用户','审核员','管理员','admin','openzgca'].includes(name)) fail(400,'请换一个用户名')
  const password = body.password
  if (typeof password !== 'string' || !password.trim() || [...password].length < 8 || [...password].length > 128) {
    fail(400,'密码需为 8 至 128 个字符，不能全为空格')
  }
  return { login, name, password }
}

export function createAccounts(root) {
  const file = join(root,'accounts.json')
  const attempts = new Map()
  let writes = Promise.resolve()

  async function load() {
    try { return JSON.parse(await readFile(file,'utf8')) }
    catch (error) {
      if (error.code !== 'ENOENT') throw error
      return []
    }
  }

  // Serialize only the commit. Derivation takes place outside the file write queue.
  function update(change) {
    const job = writes.then(async () => {
      const rows = await load()
      const now = Date.now()
      for (const row of rows) row.sessions = row.sessions.filter(s => s.expires > now)
      change(rows)
      await mkdir(root,{recursive:true,mode:0o700})
      const temp = join(root,`${randomUUID()}.tmp`)
      try {
        await writeFile(temp,JSON.stringify(rows),{mode:0o600,flag:'wx'})
        await renameWithRetry(temp,file)
      } finally {
        await rm(temp,{force:true})
      }
    })
    writes = job.catch(() => {})
    return job
  }

  function limit(key, count) {
    const now = Date.now()
    for (const [id,entry] of attempts) if (entry.until <= now) attempts.delete(id)
    const entry = attempts.get(key) ?? { count:0, until:now+60000 }
    if (entry.count >= count) fail(429,'操作过于频繁，请一分钟后再试')
    entry.count++
    attempts.set(key,entry)
  }

  async function identity(req, insecure = false) {
    const hash = sessionHash(req, insecure)
    if (!hash) return null
    const row = (await load()).find(item => item.sessions.some(s => s.hash === hash && s.expires > Date.now()))
    if (!row) return null
    return {id:row.id,login:row.login,guest:false,account:true,accounts:true,local:false,reviewer:row.reviewer===true}
  }

  // Only available to local provisioning. Public registrations never accept roles.
  async function createReviewer(input) {
    const {name,login,password} = credentials(input)
    const salt = randomBytes(16).toString('hex')
    const key = await derive(password,salt,64,params)
    await update(rows => {
      if (rows.some(row => row.name===name)) fail(409,'该用户名已注册')
      rows.push({id:`account:${randomUUID()}`,name,login,salt,key:key.toString('hex'),sessions:[],reviewer:true})
    })
  }

  async function route(req, res, action, user, insecure = false) {
    const prior = sessionHash(req, insecure)
    if (action === 'logout') {
      if (prior && user.account) await update(rows => {
        const row = rows.find(item => item.id === user.id)
        if (row) row.sessions = row.sessions.filter(s => s.hash !== prior)
      })
      res.setHeader('Set-Cookie', cookie('', 0, insecure))
      return
    }
    if (user.account) fail(409,'请先退出当前账号')
    const client = user.id ? `id:${user.id}` : `ip:${req.socket.remoteAddress || 'unknown'}`
    limit(`account:${client}`,10)
    const {name,login,password} = credentials(await readSpaceBody(req))
    const registering = action === 'register'
    const attemptKey = `${registering ? 'register' : `login:${name}`}:${client}`
    limit(attemptKey,registering ? 12 : 6)
    const existing = (await load()).find(item => item.name === name)
    if (registering && existing) fail(409,'该用户名已注册')
    const salt = existing?.salt ?? randomBytes(16).toString('hex')
    const key = await derive(password,salt,64,params)
    if (!registering && (!existing || !timingSafeEqual(key,Buffer.from(existing.key,'hex')))) {
      fail(401,'用户名或密码不正确')
    }
    const token = randomBytes(32).toString('hex')
    await update(rows => {
      let row = rows.find(item => item.name === name)
      if (registering) {
        if (row) fail(409,'该用户名已注册')
        row = { id:`account:${randomUUID()}`, name, login, salt, key:key.toString('hex'), sessions:[] }
        rows.push(row)
      } else if (row?.id !== existing.id) fail(409,'账号已变更，请重新登录')
      row.sessions = row.sessions.slice(-9)
      row.sessions.push({ hash:digest(token), expires:Date.now()+lifetime*1000 })
    })
    if (!registering) attempts.delete(attemptKey)
    res.setHeader('Set-Cookie', cookie(token, lifetime, insecure))
  }
  return { identity, route, createReviewer }
}
