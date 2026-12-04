export type AuthMode = 'gitlab' | 'dev'

/** Sign-in URL; `next` is the page to return to afterwards (e.g. a /env/... link opened from Teams). */
export function loginUrl(mode: AuthMode, devUser?: string, next?: string) {
  const q = new URLSearchParams()
  if (mode === 'dev') q.set('user', devUser ?? '')
  if (next && next !== '/') q.set('next', next)
  const qs = q.toString()
  return `/auth/login${qs ? `?${qs}` : ''}`
}
