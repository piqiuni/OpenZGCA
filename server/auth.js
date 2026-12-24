import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const localUser = { id: 'local', login: '本机用户', local: true, reviewer: true }
const visitor = { id: null, login: null, local: false, reviewer: false }
const sessionName = '__Host-zgca-session'
const stateName = '__Host-zgca-state'
const lifetime = 7 * 86400
const nonce = () => randomBytes(32).toString('hex')
const cookie = (key, value, seconds) => `${key}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`

function value(req, key) {
  return req.headers.cookie?.split(/;\s*/).find(pair => pair.startsWith(`${key}=`))?.slice(key.length + 1)
}

function redirect(res, url, cookies) {
  res.writeHead(303, { Location: url, 'Set-Cookie': cookies, 'Referrer-Policy': 'no-referrer' })
  res.end()
}

export function publicConfig(env) {
  if (!env.OPENZGCA_PUBLIC || env.OPENZGCA_PUBLIC === '0') return null
  if (env.OPENZGCA_PUBLIC !== '1') throw new Error('OPENZGCA_PUBLIC must be 0 or 1')
  const { OPENZGCA_ORIGIN: origin, GITHUB_CLIENT_ID: client, GITHUB_CLIENT_SECRET: secret } = env
  const reviewers = new Set((env.OPENZGCA_REVIEWERS ?? '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean))
  if (!origin || new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin ||
      !client?.trim() || !secret?.trim() || !reviewers.size || [...reviewers].some(s => !/^[a-z0-9-]{1,39}$/.test(s))) {
    throw new Error('Public mode requires an HTTPS OPENZGCA_ORIGIN, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET and OPENZGCA_REVIEWERS')
  }
  return { origin, client, secret, reviewers }
}

export function createAuth(root, { origin, client, secret, reviewers }, request = fetch) {
  const callback = `${origin}/auth/github/callback`
  const sessions = join(root, 'sessions')
  const pending = new Map()
  const sessionPath = sid => join(sessions, createHash('sha256').update(sid).digest('hex') + '.json')

  async function identity(req) {
    const sid = value(req, sessionName)
    if (!sid) return visitor
    let session
    try {
      session = JSON.parse(await readFile(sessionPath(sid), 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') return visitor
      if (!(error instanceof SyntaxError)) throw error
      await rm(sessionPath(sid), { force: true }).catch(() => {})
      return visitor
    }
    if (session && (typeof session.id === 'string' || Number.isSafeInteger(session.id)) &&
        typeof session.login === 'string' &&
        session.expires > Date.now()) {
      return { id:session.id, login:session.login, local:false, reviewer:reviewers.has(session.login.toLowerCase()) }
    }
    await rm(sessionPath(sid), { force: true })
    return visitor
  }

  async function route(req, res, path) {
    if (path === '/auth/logout' && req.method === 'POST') {
      const sid = value(req, sessionName)
      if (sid) await rm(sessionPath(sid), { force: true })
      res.writeHead(204, { 'Set-Cookie': cookie(sessionName, '', 0) })
      return res.end()
    }
    if (path === '/auth/github' && req.method === 'GET') {
      for (const [key, state] of pending) if (state.expires <= Date.now()) pending.delete(key)
      if (pending.size >= 4096) return res.writeHead(429).end()
      const state = nonce()
      const verifier = nonce()
      pending.set(state, { verifier, expires: Date.now() + 600_000 })
      const params = new URLSearchParams({ client_id: client, redirect_uri: callback, state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' })
      return redirect(res, `https://github.com/login/oauth/authorize?${params}`, [cookie(stateName, state, 600)])
    }
    if (path !== '/auth/github/callback' || req.method !== 'GET') return res.writeHead(404).end()
    const params = new URL(req.url, origin).searchParams
    const state = params.get('state')
    const attempt = pending.get(state)
    if (!attempt || attempt.expires <= Date.now() || state !== value(req, stateName) || !params.get('code')) {
      return res.writeHead(400).end('Invalid or expired sign-in. Please start again.')
    }
    pending.delete(state)
    const headers = { Accept: 'application/json', 'User-Agent': 'OpenZGCA' }
    const token = await request('https://github.com/login/oauth/access_token', {
      method: 'POST', headers, signal: AbortSignal.timeout(15000),
      body: new URLSearchParams({ client_id: client, client_secret: secret, redirect_uri: callback,
        code: params.get('code'), code_verifier: attempt.verifier }),
    })
    const access = token.ok && (await token.json()).access_token
    if (!access) return res.writeHead(401).end('GitHub sign-in failed')
    const profile = await request('https://api.github.com/user', {
      headers: { ...headers, Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(15000),
    })
    const { id, login } = profile.ok ? await profile.json() : {}
    if (!Number.isSafeInteger(id) || !login) return res.writeHead(401).end('GitHub profile unavailable')
    const sid = nonce()
    await mkdir(sessions, { recursive: true, mode: 0o700 })
    await writeFile(sessionPath(sid), JSON.stringify({ id, login, expires: Date.now() + lifetime * 1000 }), { mode: 0o600 })
    return redirect(res, '/', [cookie(stateName, '', 0), cookie(sessionName, sid, lifetime)])
  }
  return { route, identity }
}
