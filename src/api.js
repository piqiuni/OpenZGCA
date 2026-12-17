export const reviewing = ['127.0.0.1','localhost','[::1]'].includes(location.hostname) &&
  new URLSearchParams(location.search).get('community') === 'guest'

export function apiUrl(path) {
  return reviewing ? path.replace(/^\/api\//,'/api/community/') : path
}
