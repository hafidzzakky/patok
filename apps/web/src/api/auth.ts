export type AuthMode = 'gitlab' | 'dev'

export function loginUrl(mode: AuthMode, devUser?: string) {
  if (mode === 'dev') return `/auth/login?user=${encodeURIComponent(devUser ?? '')}`
  return '/auth/login'
}
