const community = new URLSearchParams(location.search).get('community')
export const reviewing = ['127.0.0.1','localhost','[::1]'].includes(location.hostname) &&
  (community === 'guest' || (community == null && import.meta.env.DEV && import.meta.env.OPENZGCA_COMMUNITY))

export function apiUrl(path) {
  return reviewing ? path.replace(/^\/api\//,'/api/community/') : path
}

const jsonCache = new Map()
const inflightJson = new Map()

export function invalidateCache(prefix = '') {
  for (const key of [...jsonCache.keys()]) {
    if (!prefix || key.startsWith(prefix)) jsonCache.delete(key)
  }
}

export async function cachedJson(path, { ttl = 8000, force = false } = {}) {
  const now = Date.now()
  const hit = jsonCache.get(path)
  if (!force) {
    if (hit && hit.expires > now) return hit.data
    const pending = inflightJson.get(path)
    if (pending) return pending
  }
  // Expired entries with a validator revalidate (If-None-Match -> 304) instead of re-downloading.
  const validator = !force && hit?.etag ? hit.etag : null
  const init = validator ? { cache: 'no-store', headers: { 'If-None-Match': validator } } : { cache: 'no-store' }
  const req = fetch(apiUrl(path), init).then(async res => {
    if (res.status === 304 && hit) {
      hit.expires = Date.now() + ttl
      return hit.data
    }
    if (!res.ok) throw Error(`请求失败 (${res.status})`)
    const data = await res.json()
    jsonCache.set(path, { data, expires: Date.now() + ttl, etag: res.headers.get('ETag') || null })
    return data
  }).finally(() => {
    if (inflightJson.get(path) === req) inflightJson.delete(path)
  })
  inflightJson.set(path, req)
  return req
}
