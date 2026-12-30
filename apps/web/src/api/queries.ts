import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, patch, post, put } from './client'
import type { AuthMode } from './auth'
import type {
  AppService,
  Claim,
  ClaimRequest,
  Environment,
  EnvironmentInput,
  Group,
  GroupInput,
  History,
  Lookup,
  Me,
  Person,
  QueueEntry,
  ServiceKind,
} from './types'

export const keys = {
  me: ['me'] as const,
  authMode: ['auth-mode'] as const,
  groups: ['groups'] as const,
  envs: (group?: string, includeInactive = false) => ['environments', { group: group ?? '', includeInactive }] as const,
  envsAll: ['environments'] as const,
  env: (name: string) => ['environment', name] as const,
  history: (name: string) => ['environment', name, 'history'] as const,
}

// The board is shared by the whole team, so keep it fresh without manual reloads.
const LIVE = { refetchInterval: 15_000, refetchOnWindowFocus: true } as const

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: () => api<Me>('/api/me'),
    retry: (count, err) => !(err instanceof ApiError && err.status === 401) && count < 2,
    staleTime: 5 * 60_000,
  })
}

export function useAuthMode() {
  return useQuery({
    queryKey: keys.authMode,
    queryFn: () => api<{ mode: AuthMode }>('/auth/mode'),
    staleTime: Infinity,
  })
}

export function useGroups() {
  return useQuery({ queryKey: keys.groups, queryFn: () => api<Group[]>('/api/groups'), staleTime: 60_000 })
}

export function useEnvironments(group?: string, includeInactive = false) {
  const qs = new URLSearchParams()
  if (group) qs.set('group', group)
  if (includeInactive) qs.set('includeInactive', 'true')
  return useQuery({
    queryKey: keys.envs(group, includeInactive),
    queryFn: () => api<Environment[]>(`/api/environments?${qs}`),
    ...LIVE,
  })
}

export function useEnvironment(name: string, enabled = true) {
  return useQuery({
    queryKey: keys.env(name),
    queryFn: () => api<Environment>(`/api/environments/${encodeURIComponent(name)}`),
    enabled: enabled && !!name,
    ...LIVE,
  })
}

export function useHistory(name: string) {
  return useQuery({
    queryKey: keys.history(name),
    queryFn: () => api<History>(`/api/environments/${encodeURIComponent(name)}/history`),
    ...LIVE,
  })
}

/** Drops claims from every cached environment, so a release shows at once. */
function dropClaim(qc: ReturnType<typeof useQueryClient>, drop: (c: Claim) => boolean) {
  const strip = (e: Environment) => ({ ...e, claims: e.claims.filter((c) => !drop(c)) })
  qc.setQueriesData<Environment[]>({ queryKey: keys.envsAll }, (old) => old?.map(strip))
  qc.setQueriesData<Environment>({ queryKey: ['environment'] }, (old) =>
    old && 'claims' in old ? strip(old) : old,
  )
}

function useClaimMutation<TVars, TResult>(
  fn: (vars: TVars) => Promise<TResult>,
  optimisticDrop?: (vars: TVars) => (c: Claim) => boolean,
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onMutate: async (vars) => {
      if (!optimisticDrop) return {}
      await qc.cancelQueries({ queryKey: keys.envsAll })
      const snapshot = [...qc.getQueriesData({ queryKey: keys.envsAll }), ...qc.getQueriesData({ queryKey: ['environment'] })]
      dropClaim(qc, optimisticDrop(vars))
      return { snapshot }
    },
    onError: (_err, _vars, ctx) => {
      if (ctx && 'snapshot' in ctx && ctx.snapshot) ctx.snapshot.forEach(([key, data]) => qc.setQueryData(key, data))
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: keys.envsAll })
      qc.invalidateQueries({ queryKey: ['environment'] })
    },
  })
}

export function useClaim() {
  return useClaimMutation(({ name, ...body }: ClaimRequest & { name: string }) =>
    post<Claim[]>(`/api/environments/${encodeURIComponent(name)}/claim`, body),
  )
}

/** Session actions: everything `holder` (default: me) holds in env `name`, all at once. */
const sessionUrl = (name: string, action: string) => `/api/environments/${encodeURIComponent(name)}/session/${action}`

export function useSessionExtend() {
  return useClaimMutation(({ name, holder, durationMinutes }: { name: string; holder?: string; durationMinutes: number }) =>
    post<Claim[]>(sessionUrl(name, 'extend'), { holder, durationMinutes }),
  )
}

export function useSessionRelease() {
  return useClaimMutation(
    ({ name, holder }: { name: string; holder: string }) => post<Claim[]>(sessionUrl(name, 'release'), { holder }),
    ({ name, holder }) =>
      (c) => c.env === name && c.username.toLowerCase() === holder.toLowerCase(),
  )
}

/** Hands holder's claims in env (all, or claimIds) to `to`; durationMinutes 0 keeps the time left. */
export function useSessionTransfer() {
  return useClaimMutation(
    ({ name, ...body }: { name: string; holder: string; to: string; claimIds?: number[]; durationMinutes: number }) =>
      post<Claim[]>(sessionUrl(name, 'transfer'), body),
  )
}

export function useSessionMembers() {
  return useClaimMutation(({ name, holder, members }: { name: string; holder?: string; members: string[] }) =>
    put<Claim[]>(sessionUrl(name, 'members'), { holder, members }),
  )
}

export function useSessionTicket() {
  return useClaimMutation(({ name, holder, ticket, ticketUrl }: { name: string; holder?: string; ticket: string; ticketUrl: string }) =>
    put<Claim[]>(sessionUrl(name, 'ticket'), { holder, ticket, ticketUrl }),
  )
}

export function useExtend() {
  return useClaimMutation(({ id, durationMinutes }: { id: number; durationMinutes: number }) =>
    post<Claim>(`/api/claims/${id}/extend`, { durationMinutes }),
  )
}

export function useRelease() {
  return useClaimMutation(
    ({ id }: { id: number }) => post<Claim>(`/api/claims/${id}/release`),
    ({ id }) => (c) => c.id === id,
  )
}

export function useUpdateMembers() {
  return useClaimMutation(({ id, members }: { id: number; members: string[] }) =>
    put<Claim>(`/api/claims/${id}/members`, { members }),
  )
}

// ---------------------------------------------------------------- queue

export function useJoinQueue() {
  return useClaimMutation(({ name, serviceId, wholeEnv, lane }: { name: string; serviceId?: number; wholeEnv?: boolean; lane?: 'fe' | 'be' }) =>
    post<QueueEntry>(`/api/environments/${encodeURIComponent(name)}/queue`, { serviceId, wholeEnv, lane }),
  )
}

export function useLeaveQueue() {
  return useClaimMutation(({ id }: { id: number }) => api<void>(`/api/queue/${id}`, { method: 'DELETE' }))
}

// ---------------------------------------------------------------- services & people

export function useServices(group?: string) {
  return useQuery({
    queryKey: ['services', group ?? ''],
    queryFn: () => api<AppService[]>(`/api/services${group ? `?group=${encodeURIComponent(group)}` : ''}`),
    staleTime: 60_000,
  })
}

export function useCreateService() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { group: string; project: string; name?: string }) => post<AppService>('/api/admin/services', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['services'] }),
  })
}

export interface ImportResult {
  group: string
  project: string
  name: string
  kind: ServiceKind
  status: 'created' | 'updated' | 'unchanged'
}

/** Registers many services at once: {"<group slug>": ["path/to/project", {project, name?, kind?}]}. */
export function useImportServices() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: Record<string, unknown[]>) => post<ImportResult[]>('/api/admin/services/import', input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['services'] })
      qc.invalidateQueries({ queryKey: keys.envsAll })
    },
  })
}

export function useUpdateService() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: { id: number; name?: string; kind?: ServiceKind }) =>
      patch<AppService>(`/api/admin/services/${id}`, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['services'] })
      qc.invalidateQueries({ queryKey: keys.envsAll })
    },
  })
}

export function useDeleteService() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api<void>(`/api/admin/services/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['services'] }),
  })
}

/** Everyone Patok knows, keyed by lower-cased username, for names and GitLab avatars. */
export function usePeople() {
  return useQuery({
    queryKey: ['people'],
    queryFn: async () => {
      const list = await api<Person[]>('/api/users')
      return new Map(list.map((p) => [p.username.toLowerCase(), p]))
    },
    staleTime: 5 * 60_000,
  })
}

export function usePeopleSearch(query: string) {
  const qc = useQueryClient()
  return useQuery({
    queryKey: ['people-search', query],
    queryFn: async () => {
      const r = await api<Lookup<Person>>(`/api/gitlab/users?search=${encodeURIComponent(query)}`)
      // New faces from GitLab: refresh the avatar directory in the background.
      if (r.source === 'gitlab') qc.invalidateQueries({ queryKey: ['people'] })
      return r
    },
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  })
}

export function useBranchSearch(project: string | undefined, query: string) {
  return useQuery({
    queryKey: ['branches', project, query],
    queryFn: () =>
      api<Lookup<string>>(`/api/gitlab/branches?project=${encodeURIComponent(project!)}&search=${encodeURIComponent(query)}`),
    enabled: !!project,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  })
}

export function useCreateEnvironment() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: EnvironmentInput) => post<Environment>('/api/admin/environments', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.envsAll }),
  })
}

export function useUpdateEnvironment() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ name, ...input }: EnvironmentInput & { name: string }) =>
      patch<Environment>(`/api/admin/environments/${encodeURIComponent(name)}`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.envsAll }),
  })
}

export function useUpsertGroup() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ slug, ...input }: GroupInput) => put<void>(`/api/admin/groups/${encodeURIComponent(slug)}`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.groups }),
  })
}

export function useLogout() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => post<void>('/auth/logout'),
    // Leave even if the request fails (e.g. the session already expired): the login page shows next.
    onSettled: () => {
      qc.clear()
      window.location.replace('/')
    },
  })
}
