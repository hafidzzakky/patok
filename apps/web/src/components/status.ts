import { ticketOf, type Ticket } from './Ticket'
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
 * Everything one person holds in an env. Patok keeps a session's service claims together: one
 * member list, and timed claims end at the same time, so they are shown and managed as one.
 */
export interface Session {
  username: string
  claims: Claim[]
  /** Service names, in claim order. */
  names: string[]
  members: string[]
  /** Latest end time of the timed claims; null when every claim is without a time limit. */
  expiresAt: string | null
  /** Some claims have a time limit (so "+1 jam" applies). */
  timed: boolean
  startedAt: string
  source: Claim['source']
  branches: string[]
  /** The session's ticket (shared by its claims). */
  ticket: Ticket
}

export function sessions(claims: Claim[]): Session[] {
  const by = new Map<string, Claim[]>()
  for (const c of claims) {
    const k = c.username.toLowerCase()
    by.set(k, [...(by.get(k) ?? []), c])
  }
  return [...by.values()].map((cs) => {
    const timed = cs.filter((c) => c.expiresAt)
    const expiresAt = timed.reduce<string | null>((m, c) => (!m || c.expiresAt! > m ? c.expiresAt : m), null)
    return {
      username: cs[0].username,
      claims: cs,
      names: cs.map((c) => (c.wholeEnv ? 'seluruh env' : claimName(c))),
      members: [...new Set(cs.flatMap((c) => c.members))],
      expiresAt,
      timed: timed.length > 0,
      startedAt: cs.reduce((m, c) => (c.startedAt < m ? c.startedAt : m), cs[0].startedAt),
      source: cs.every((c) => c.source === 'ci') ? 'ci' : 'web',
      branches: [...new Set(cs.map((c) => c.branch).filter(Boolean))],
      ticket: ticketOf(cs.find((c) => c.ticket || c.ticketUrl) ?? cs[0]),
    }
  })
}

/** What a claim covers: its service, or "Frontend"/"Backend" for a lane claim that names none. */
export const claimName = (c: Claim) => c.service?.name ?? (c.lane === 'fe' ? 'Frontend' : c.lane === 'be' ? 'Backend' : '—')
export const isFE = (c: Claim) => !c.wholeEnv && (c.lane === 'fe' || c.service?.kind === 'fe')
/** The claim's lane for its BE/FE chip; nothing for a whole-env claim. */
export const laneOf = (c: Claim): 'be' | 'fe' | undefined => (c.wholeEnv ? undefined : isFE(c) ? 'fe' : 'be')

/** The claim holding the env's frontend lane (FE is one per env), if any. */
export const feClaim = (env: Environment) =>
  env.claims.find(isFE)

/** What is still free in a partly used env: "Frontend masih kosong", "Backend masih kosong", or none. */
export function freeLanes(env: Environment): string {
  const be = env.claims.some((c) => laneOf(c) === 'be')
  const fe = env.claims.some((c) => laneOf(c) === 'fe')
  if (be && fe) return 'Backend dan Frontend sedang dipakai'
  if (be) return 'Frontend masih bisa di-claim'
  if (fe) return 'Backend masih bisa di-claim'
  return ''
}

/**
 * The backend's holder other than `me`, if any. BE is one holder per env (backend services share
 * the env's database, so two people's migrations must not meet); the holder may hold several.
 */
export const beClaim = (env: Environment, me: User) =>
  env.claims.find((c) => laneOf(c) === 'be' && c.username.toLowerCase() !== me.username.toLowerCase())

export const sessionExpiring = (s: Session, now: number) => !!s.expiresAt && remaining(s.expiresAt, now) <= EXPIRING_MINUTES
export const sessionCanDeploy = (s: Session, me: User) => s.claims.some((c) => canDeploy(c, me))

/** "dev-003 (payment-svc, cart-svc)" */
export const scopeName = (env: string, names: string[]) =>
  names.length && !names.includes('seluruh env') ? `${env} (${names.join(', ')})` : env

/** Services that still run a feature branch nobody holds any more. */
export const dirtyServices = (env: Environment) => (env.running ?? []).filter((r) => r.dirty)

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
