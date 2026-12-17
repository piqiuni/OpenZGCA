import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { localUser } from './auth.js'
import { createAccounts } from './accounts.js'
import { createApi } from './local.js'
import { serve } from './start.js'
import { printFiles } from './print-catalog.js'

export const guestHost = 'openzgca.resha.top'
const origin = `https://${guestHost}`
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const admin = Symbol('local review')

function guestIdentity(req, res) {
  let token = req.headers.cookie?.match(/(?:^|;\s*)__Host-openzgca-guest=([a-f0-9]{64})(?:;|$)/)?.[1]
  if (!token && req.method === 'GET' && req.url.split('?')[0] === '/api/me') {
    token = randomBytes(32).toString('hex')
    res.setHeader('Set-Cookie', `__Host-openzgca-guest=${token}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`)
  }
  const hash = token && createHash('sha256').update(token).digest('hex')
  return { id:hash ? `guest:${hash}` : null, login:hash ? `访客 ${hash.slice(0,6)}` : null,
    guest:true, account:false, accounts:true, local:false, reviewer:false }
}

function deny(res, error, status = 403) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
  res.end(JSON.stringify({ error }))
}

export function guestHandler(root, dist) {
  // Both entry points use the same write queue. Local test data stays separate.
  const data = join(root,'.local','community')
  const accounts = createAccounts(data)
  const current = Symbol('community identity')
  async function identity(req,res) {
    if (req[admin]) return localUser
    return req[current] ??= await accounts.identity(req) ?? guestIdentity(req,res)
  }
  const api = createApi(data, { identity })
  let pending = 0, requests = 0, resetAt = 0
  return async (req, res, next) => {
    const host = req.headers.host?.toLowerCase()
    const path = req.url.split('?')[0]
    const local = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)
    const fromProxy = req.headers.forwarded || req.headers['x-forwarded-for'] || req.headers['x-forwarded-host'] || req.headers['x-forwarded-proto']
    if (!loopback.has(req.socket.remoteAddress)) return deny(res,'来源不可用')
    if (local) {
      if (fromProxy) return deny(res,'代理须保留站点域名')
      if (!path.startsWith('/api/community/')) return next()
      if (req.method !== 'GET' && req.headers.origin !== `http://${host}`) return deny(res,'请从本机审核页操作')
      req[admin] = true
      req.url = req.url.replace('/api/community/', '/api/')
      return api(req, res, () => deny(res,'接口不存在',404))
    }
    if (host !== guestHost && host !== `${guestHost}:443`) return deny(res,'未启用此域名')
    res.setHeader('X-Content-Type-Options','nosniff')
    if (!path.startsWith('/api/')) {
      // Only curated copies are public. The original review attachments stay private.
      const deskTemplate = /^\/templates\/desk-(?:single|row3)\.(?:zip|glb)$/.test(path)
      const sculta = /^\/(?:assets\/sculta-[\w-]+\.wasm|templates\/sculta-v1\.(?:zip|txt)|licenses\/sculta\.txt)$/.test(path)
      if (!sculta && !deskTemplate && !['/dorm/room.glb','/dorm/c3-public.glb'].includes(path) && !printFiles.includes(path.slice(1)) && !/^\/(?:index\.html|mark\.svg|dorm\/render\.webp|templates\/(?:asset-v1|c3-dorm-v1)\.(?:zip|json|txt)|assets\/[\w.-]+\.(?:css|js|webp))?$/.test(path)) {
        return deny(res,'文件不存在',404)
      }
      try { return await serve(dist,path,req,res) }
      catch { return res.headersSent ? res.destroy() : deny(res,'网页构建尚未就绪',404) }
    }
    if (req.method === 'GET') return api(req,res,next)
    if (req.method !== 'POST' || req.headers.origin !== origin) return deny(res,'请从共建网页提交')
    if (Date.now() >= resetAt) { requests = 0; resetAt = Date.now() + 60000 }
    if (pending >= 2 || requests >= 60) return deny(res,'共建请求较多，请稍后再试',429)
    requests++
    pending++
    try {
      const user = await identity(req,res)
      if (!user.id) return deny(res,'请允许本站保存 Cookie，刷新后重试',401)
      const account = path.match(/^\/api\/account\/(register|login|logout)$/)
      if (!account) return await api(req,res,next)
      await accounts.route(req,res,account[1],user)
      res.writeHead(account[1] === 'register' ? 201 : 200,
        {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
      res.end(JSON.stringify({ok:true}))
    } catch (error) {
      if (res.headersSent) return res.destroy()
      return deny(res,error.status ? error.message : '账号服务暂时不可用',error.status || 500)
    } finally { pending-- }
  }
}
