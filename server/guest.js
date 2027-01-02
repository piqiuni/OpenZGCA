import { createHash, randomBytes } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { localUser } from './auth.js'
import { createAccounts } from './accounts.js'
import { createApi } from './local.js'
import { printFiles } from './print-catalog.js'
import { serve } from './static.js'

export const guestHost = process.env.OPENZGCA_GUEST_HOST?.trim().toLowerCase() || 'openzgca.resha.top'
const origin = `https://${guestHost}`
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const admin = Symbol('local review')

function isPrivateIPv4(raw) {
  if (typeof raw !== 'string') return false
  const ip = raw.startsWith('::ffff:') ? raw.slice(7) : raw
  const parts = ip.split('.')
  if (parts.length !== 4) return false
  const octets = parts.map(p => (/^\d{1,3}$/.test(p) ? Number(p) : -1))
  if (octets.some(n => n < 0 || n > 255)) return false
  const [a, b] = octets
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

function guestIdentity(req, res, insecure = false) {
  const name = insecure ? 'openzgca-lan-guest' : '__Host-openzgca-guest'
  const pattern = insecure
    ? /(?:^|;\s*)openzgca-lan-guest=([a-f0-9]{64})(?:;|$)/
    : /(?:^|;\s*)__Host-openzgca-guest=([a-f0-9]{64})(?:;|$)/
  let token = req.headers.cookie?.match(pattern)?.[1]
  if (!token && req.method === 'GET' && req.url.split('?')[0] === '/api/me') {
    token = randomBytes(32).toString('hex')
    const secureAttr = insecure ? '' : ' Secure;'
    res.setHeader('Set-Cookie', `${name}=${token}; Path=/; Max-Age=2592000; HttpOnly;${secureAttr} SameSite=Lax`)
  }
  const hash = token && createHash('sha256').update(token).digest('hex')
  return { id:hash ? `guest:${hash}` : null, login:hash ? `访客 ${hash.slice(0,6)}` : null,
    guest:true, account:false, accounts:true, local:false, reviewer:false }
}

function deny(res, error, status = 403) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
  res.end(JSON.stringify({ error }))
}

export function guestHandler(root, dist, { allowLan = process.env.OPENZGCA_ALLOW_LAN === '1' } = {}) {
  // Both entry points use the same write queue. Local test data stays separate.
  const data = join(root,'.local','community')
  const accounts = createAccounts(data)
  const current = Symbol('community identity')
  const lanMode = Symbol('lan mode')
  async function identity(req,res) {
    if (req[admin]) return localUser
    const insecure = Boolean(req[lanMode])
    return req[current] ??= await accounts.identity(req, insecure) ?? guestIdentity(req, res, insecure)
  }
  const api = createApi(data, { identity }, console, 'community')
  const buckets = new Map()
  let active = 0
  function bucketFor(id) {
    const now = Date.now()
    if (buckets.size > 256) {
      for (const [key,entry] of buckets) {
        if (entry.resetAt <= now && entry.pending === 0) buckets.delete(key)
      }
    }
    let bucket = buckets.get(id)
    if (!bucket) {
      bucket = { pending:0, requests:0, resetAt:now + 60000 }
      buckets.set(id,bucket)
    } else if (now >= bucket.resetAt) {
      bucket.requests = 0
      bucket.resetAt = now + 60000
    }
    return bucket
  }
  return async (req, res, next) => {
    res.setHeader('X-Frame-Options','SAMEORIGIN')
    res.setHeader('Permissions-Policy','camera=(), microphone=()')
    const host = req.headers.host?.toLowerCase()
    const path = req.url.split('?')[0]
    const calibration = /^\/api\/calibration\/(?:open|model|confirm)$/.test(path)
    const tokenTaskAction = /^\/api\/tasks\/[\w-]+\/(?:submit|evolve|calibration-link)$/.test(path) &&
      typeof req.headers['x-task-update-token'] === 'string' &&
      /^[a-f0-9]{64}$/.test(req.headers['x-task-update-token'])
    const local = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)
    const fromProxy = req.headers.forwarded || req.headers['x-forwarded-for'] || req.headers['x-forwarded-host'] || req.headers['x-forwarded-proto']
    const remote = req.socket.remoteAddress
    const isLoopback = loopback.has(remote)
    const isLanClient = allowLan && isPrivateIPv4(remote)
    if (!isLoopback && !isLanClient) return deny(res,'来源不可用')
    if (isLoopback && local) {
      if (fromProxy) return deny(res,'代理须保留站点域名')
      if (calibration) {
        if (req.method === 'POST' && req.headers.origin !== `http://${host}`) return deny(res,'请从校准网页提交')
        return api(req, res, () => deny(res,'接口不存在',404))
      }
      const transfer = path === '/api/print-transfer' || path.startsWith('/api/print-transfer/')
      if (!transfer && !path.startsWith('/api/community/')) {
        // Direct visits to http://127.0.0.1:<port>/ read the same public API as a LAN guest.
        // Never admin: reviewer privileges stay exclusive to the /api/community/* + Origin route.
        if ((req.method === 'GET' || req.method === 'HEAD') && path.startsWith('/api/')) {
          req[lanMode] = true
          return api(req, res, () => deny(res,'接口不存在',404))
        }
        return next()
      }
      if (req.method !== 'GET' && !(transfer && req.method === 'HEAD') && req.headers.origin !== `http://${host}`) return deny(res,'请从本机审核页操作')
      req[admin] = true
      req.url = req.url.replace('/api/community/', '/api/')
      return api(req, res, () => deny(res,'接口不存在',404))
    }
    const hostName = host?.replace(/:\d+$/, '') || ''
    const isPublicHost = host === guestHost || host === `${guestHost}:443`
    const isLanHost = allowLan && !fromProxy && isPrivateIPv4(hostName)
    if (!isPublicHost && !isLanHost) return deny(res,'未启用此域名')
    req[lanMode] = isLanHost
    const expectedOrigin = isLanHost ? `http://${host}` : origin
    res.setHeader('X-Content-Type-Options','nosniff')
    if (!path.startsWith('/api/')) {
      // Only curated copies are public. The original review attachments stay private.
      const deskTemplate = /^\/templates\/(?:desk-(?:single|row3)|meeting-c8)\.(?:zip|glb)$/.test(path)
      const deskAsset = /^\/desk-assets\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:glb|json|md)$/.test(path)
      const asset = /^\/assets\/[\w.-]+\.(?:css|js|webp|woff2|svg|png|jpg|jpeg|wasm|glb|wav)$/i.test(path)
      const rootFile = path === '/' || ['/index.html','/mark.svg','/favicon.ico','/dorm/render.webp'].includes(path)
      const templateFile = /^\/templates\/(?:asset-v1|c3-dorm-v1)\.(?:zip|json|txt)$/.test(path)
      const walkPeople = /^\/walk-people\/(?:(?:walker|hiker|older)\.glb|CREDITS\.md)$/.test(path)
      const surroundings = /^\/surroundings\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.glb$/.test(path)
      const gameAssets = /^\/games-assets\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:glb|wasm|js)$/.test(path)
      const tutorial = path === '/tutorial/co-building-tutorial.mp4' ||
        /^\/tutorial\/[\w.-]+\.(?:mp4|webm|jpg|png|webp)$/.test(path)
      if (!deskTemplate && !deskAsset && !asset && !rootFile && !templateFile && !walkPeople && !surroundings && !gameAssets && !tutorial &&
          !['/dorm/room.glb','/dorm/c3-public.glb'].includes(path) && !printFiles.includes(path.slice(1))) {
        return deny(res,'文件不存在',404)
      }
      try { return await serve(dist,path,req,res) }
      catch { return res.headersSent ? res.destroy() : deny(res,'网页构建尚未就绪',404) }
    }
    if (req.method === 'GET' || req.method === 'HEAD') return api(req,res,next)
    if (req.method !== 'POST' || req.headers.origin !== expectedOrigin) return deny(res,'请从共建网页提交')
    const user = await identity(req,res)
    const bucket = bucketFor(user.id || `ip:${req.socket.remoteAddress || 'unknown'}`)
    if (active >= 16 || bucket.pending >= 3 || bucket.requests >= 120) return deny(res,'共建请求较多，请稍后再试',429)
    active++
    bucket.pending++
    bucket.requests++
    try {
      const account = path.match(/^\/api\/account\/(register|login|logout)$/)
      if (account && user.id) {
        await accounts.route(req,res,account[1],user,isLanHost)
        res.writeHead(account[1] === 'register' ? 201 : 200,
          {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
        return res.end(JSON.stringify({ok:true}))
      }
      if (!user.id && !calibration && !tokenTaskAction) return deny(res,'请允许本站保存 Cookie，刷新后重试',401)
      if (!account) return await api(req,res,next)
      return deny(res,'请允许本站保存 Cookie，刷新后重试',401)
    } catch (error) {
      if (res.headersSent) return res.destroy()
      return deny(res,error.status ? error.message : '账号服务暂时不可用',error.status || 500)
    } finally {
      active--
      bucket.pending--
    }
  }
}

export async function buildCommunityServer(root, options = {}) {
  const dist = await realpath(join(root, 'dist'))
  const handle = guestHandler(root, dist, options)
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('X-Frame-Options', 'SAMEORIGIN')
    res.setHeader('Permissions-Policy', 'camera=(), microphone=()')
    try {
      await handle(req, res, () => serve(dist, req.url.split('?')[0], req, res))
    } catch (error) {
      if (res.headersSent) return res.destroy()
      const missing = ['ENOENT', 'ENOTDIR'].includes(error.code)
      deny(res, missing ? '文件不存在' : '服务暂时不可用', missing ? 404 : 500)
    }
  })
}
