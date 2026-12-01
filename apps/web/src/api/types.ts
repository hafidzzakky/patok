// Mirrors the JSON returned by apps/api (internal/envlock/models.go).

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
}

export interface Me {
  user: User
  policy: Policy
}

export interface Group {
  id: number
  slug: string
  name: string
  hasWebhook: boolean
}

export interface Claim {
  id: number
  username: string
  branch: string
  purpose: string
  source: 'web' | 'ci'
  startedAt: string
  expiresAt: string
  releasedAt?: string
  releaseReason?: 'released' | 'expired' | 'admin'
}

export interface Deployment {
  id: number
  username: string
  ref: string
  sha: string
  project: string
  pipelineUrl: string
  status: 'success' | 'failed'
  forced: boolean
  deployedAt: string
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
  claim: Claim | null
  lastDeployment: Deployment | null
}

export interface History {
  claims: Claim[]
  deployments: Deployment[]
}

export interface ClaimRequest {
  durationMinutes?: number
  branch?: string
  purpose?: string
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
  teamsWebhookUrl?: string
}
