const nicknameKey = 'openzgca.nickname'
export function readNickname() {
  try { return localStorage.getItem(nicknameKey) || '' } catch { return '' }
}
export function rememberNickname(value) {
  try { localStorage.setItem(nicknameKey,value.trim()) } catch { /* Storage is optional. */ }
}
