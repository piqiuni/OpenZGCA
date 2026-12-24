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
  if (!force) {
    const hit = jsonCache.get(path)
    if (hit && hit.expires > now) return hit.data
    const pending = inflightJson.get(path)
    if (pending) return pending
  }
  const req = fetch(apiUrl(path), { cache: 'no-store' }).then(async res => {
    if (!res.ok) throw Error(`请求失败 (${res.status})`)
    const data = await res.json()
    jsonCache.set(path, { data, expires: Date.now() + ttl })
    return data
  }).finally(() => {
    if (inflightJson.get(path) === req) inflightJson.delete(path)
  })
  inflightJson.set(path, req)
  return req
}
