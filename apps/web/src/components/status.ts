import type { Environment, User } from '../api/types'
import { remaining } from '../lib/time'

export type EnvStatus = 'free' | 'mine' | 'held' | 'expiring' | 'inactive'

export const EXPIRING_MINUTES = 30

export function envStatus(env: Environment, me: User, now: number): EnvStatus {
  if (!env.active) return 'inactive'
  if (!env.claim) return 'free'
  if (remaining(env.claim.expiresAt, now) <= EXPIRING_MINUTES) return 'expiring'
  return isMine(env, me) || isMember(env, me) ? 'mine' : 'held'
}

/** The viewer holds the claim. */
export const isMine = (env: Environment, me: User) =>
  env.claim?.username.toLowerCase() === me.username.toLowerCase()

/** The viewer is a teammate on someone else's claim (may deploy, may not release). */
export const isMember = (env: Environment, me: User) =>
  !!env.claim?.members.some((m) => m.toLowerCase() === me.username.toLowerCase())

/**
 * Status → daisyUI semantic color, shown as a dot and a word (no pills, no colored bars).
 * Full class names are spelled out so Tailwind's scanner keeps them; colors live in theme/theme.css.
 */
export const STATUS: Record<EnvStatus, { label: string; text: string; dot: string; flash: string }> = {
  free: { label: 'Kosong', text: 'text-success', dot: 'bg-success', flash: 'var(--color-success)' },
  mine: { label: 'Punyamu', text: 'text-primary', dot: 'bg-primary', flash: 'var(--color-primary)' },
  held: { label: 'Dipakai', text: 'text-error', dot: 'bg-error', flash: 'var(--color-error)' },
  expiring: { label: 'Hampir habis', text: 'text-warning', dot: 'bg-warning', flash: 'var(--color-warning)' },
  inactive: { label: 'Nonaktif', text: 'text-base-content/50', dot: 'bg-base-content/30', flash: 'var(--color-base-content)' },
}
