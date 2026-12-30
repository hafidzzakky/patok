// Mirrors the JSON returned by apps/api (internal/patok/models.go).

export interface User {
  username: string
  name: string
  avatarUrl: string
  isAdmin: boolean
}

export interface Policy {
  defaultClaimMinutes: number
  maxClaimMinutes: number
  maxClaimsPerUserPerGroup: number
  allowIndefinite: boolean
  /** Turns a ticket code into a link, e.g. https://itsm.example/browse/{code} ('' = off). */
  ticketUrlTemplate: string
}

export interface Me {
  user: User
  policy: Policy
}

export interface Group {
  id: number
  slug: string
  name: string
}

/** A service: a GitLab project of a group, deployed into its environments. */
export type ServiceKind = 'be' | 'fe' | 'other'

export interface ServiceRef {
  id: number
  name: string
  project: string
  /** Backend, frontend or other; guessed from the GitLab path, editable by admins. */
  kind: ServiceKind
}

export interface AppService extends ServiceRef {
  group: string
  /** admin = registered on the Admin page; ci = registered by the old pipeline integration. */
  source: 'admin' | 'ci'
}

export interface Claim {
  id: number
  env: string
  /** true: locks the whole env. false: only `service`, others can claim other services. */
  wholeEnv: boolean
  /** 'be': one holder per env (services optional) · 'fe': one per env (service optional) · '': whole env. */
  lane: '' | 'be' | 'fe'
  /** The service the claim is about (for a whole-env claim: optional, where the branch lives). */
  service: ServiceRef | null
  username: string
  branch: string
  purpose: string
  /** Ticket code shown on cards (ITSM-1234); shared by the holder's claims in the env. */
  ticket: string
  /** Optional link to the ticket (Planner task, ITSM page). */
  ticketUrl: string
  source: 'web' | 'ci' | 'transfer'
  /** Teammates who may also deploy while this claim is held. */
  members: string[]
  startedAt: string
  /** null = no time limit (only released by hand). */
  expiresAt: string | null
  indefinite: boolean
  releasedAt?: string
  releaseReason?: 'released' | 'expired' | 'admin' | 'merged' | 'transferred'
  /** Handover: who passed this claim on to its holder. */
  transferredFrom?: string
  /** Handover: who this (closed) claim was passed to. */
  transferredTo?: string
}

export interface Environment {
  id: number
  name: string
  group: string
  groupName: string
  namespace: string
  url: string
  description: string
  active: boolean
  /** Open claims: one whole-env claim, or any number of claims on different services. */
  claims: Claim[]
  /** People waiting for something held here, oldest first. */
  queue: QueueEntry[]
}

/** Someone waiting for a held service (or the whole env). */
export interface QueueEntry {
  id: number
  env: string
  wholeEnv: boolean
  /** Waits for the env's frontend lane. */
  fe: boolean
  /** Waits for the env's backend lane (one holder per env). */
  be: boolean
  service: ServiceRef | null
  username: string
  createdAt: string
  /** 1 = next in line for this service (or the whole env). */
  position: number
}

export interface History {
  claims: Claim[]
}

export interface ClaimRequest {
  serviceId?: number
  /** Several services in one claim; they join the holder's session in the env. */
  serviceIds?: number[]
  lane?: 'be' | 'fe'
  wholeEnv: boolean
  durationMinutes?: number
  indefinite?: boolean
  members?: string[]
  branch?: string
  purpose?: string
  ticket?: string
  ticketUrl?: string
}

export interface EnvironmentInput {
  name?: string
  group?: string
  namespace?: string
  url?: string
  description?: string
  active?: boolean
}

export interface GroupInput {
  slug: string
  name: string
}

/** A GitLab user as Patok knows them (avatar URL comes from GitLab). */
export interface Person {
  username: string
  name: string
  avatarUrl: string
}

/** A search answered by GitLab (as the signed-in user) or, as a fallback, from Patok's own data. */
export interface Lookup<T> {
  items: T[]
  source: 'gitlab' | 'patok'
  needsRelogin: boolean
}
