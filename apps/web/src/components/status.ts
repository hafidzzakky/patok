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
 * Status → daisyUI semantic color. Full class names are spelled out so Tailwind's
 * scanner keeps them; the actual colors live in theme/theme.css.
 */
export const STATUS: Record<
  EnvStatus,
  { label: string; badge: string; text: string; bar: string; dot: string; progress: string }
> = {
  free: { label: 'Kosong', badge: 'badge-success', text: 'text-success', bar: 'bg-success', dot: 'status-success', progress: 'text-success' },
  mine: { label: 'Punyamu', badge: 'badge-primary', text: 'text-primary', bar: 'bg-primary', dot: 'status-primary', progress: 'text-primary' },
  held: { label: 'Dipakai', badge: 'badge-error', text: 'text-error', bar: 'bg-error', dot: 'status-error', progress: 'text-error' },
  expiring: { label: 'Hampir habis', badge: 'badge-warning', text: 'text-warning', bar: 'bg-warning', dot: 'status-warning', progress: 'text-warning' },
  inactive: { label: 'Nonaktif', badge: 'badge-neutral', text: 'text-base-content/50', bar: 'bg-base-300', dot: 'status-neutral', progress: 'text-base-content/40' },
}
