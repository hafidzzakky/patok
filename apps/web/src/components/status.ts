import type { Claim, Environment, User } from '../api/types'
import { remaining } from '../lib/time'

export type EnvStatus = 'free' | 'mine' | 'held' | 'partial' | 'expiring' | 'inactive'

export const EXPIRING_MINUTES = 30

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** The viewer holds this claim. */
export const holds = (c: Claim, me: User) => same(c.username, me.username)

/** The viewer may deploy under this claim (holder or teammate). */
export const canDeploy = (c: Claim, me: User) => holds(c, me) || c.members.some((m) => same(m, me.username))

/** The claim that locks the whole env, if any. */
export const wholeClaim = (env: Environment) => env.claims.find((c) => c.wholeEnv) ?? null

/** Claims on single services (BE devs sharing an env). */
export const serviceClaims = (env: Environment) => env.claims.filter((c) => !c.wholeEnv)

export const isExpiring = (c: Claim, now: number) => remaining(c.expiresAt, now) <= EXPIRING_MINUTES

/**
 * One status for the whole env card:
 * - a whole-env claim decides it as before (mine / held / expiring);
 * - otherwise, any service claim makes it "partial" (still claimable for other services), or "mine"
 *   when the viewer is in one of them.
 */
export function envStatus(env: Environment, me: User, now: number): EnvStatus {
  if (!env.active) return 'inactive'
  const whole = wholeClaim(env)
  if (whole) {
    if (isExpiring(whole, now)) return 'expiring'
    return canDeploy(whole, me) ? 'mine' : 'held'
  }
  const services = serviceClaims(env)
  if (services.length === 0) return 'free'
  if (services.some((c) => canDeploy(c, me))) return 'mine'
  return 'partial'
}

/** The viewer holds or is a member of a claim on this env. */
export const isMine = (env: Environment, me: User) => env.claims.some((c) => canDeploy(c, me))

/**
 * Status → daisyUI semantic color, shown as a dot and a word (no pills, no colored bars).
 * Full class names are spelled out so Tailwind's scanner keeps them; colors live in theme/theme.css.
 */
export const STATUS: Record<EnvStatus, { label: string; text: string; dot: string; flash: string }> = {
  free: { label: 'Kosong', text: 'text-success', dot: 'bg-success', flash: 'var(--color-success)' },
  mine: { label: 'Punyamu', text: 'text-primary', dot: 'bg-primary', flash: 'var(--color-primary)' },
  held: { label: 'Dipakai', text: 'text-error', dot: 'bg-error', flash: 'var(--color-error)' },
  partial: { label: 'Sebagian dipakai', text: 'text-info', dot: 'bg-info', flash: 'var(--color-info)' },
  expiring: { label: 'Hampir habis', text: 'text-warning', dot: 'bg-warning', flash: 'var(--color-warning)' },
  inactive: { label: 'Nonaktif', text: 'text-base-content/50', dot: 'bg-base-content/30', flash: 'var(--color-base-content)' },
}
