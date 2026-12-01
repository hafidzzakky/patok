import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, patch, post, put } from './client'
import type { AuthMode } from './auth'
import type {
  Claim,
  ClaimRequest,
  Environment,
  EnvironmentInput,
  Group,
  GroupInput,
  History,
  Me,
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

export function useEnvironment(name: string) {
  return useQuery({
    queryKey: keys.env(name),
    queryFn: () => api<Environment>(`/api/environments/${encodeURIComponent(name)}`),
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

/** Patches one environment's claim in every cached list, for optimistic updates. */
function setClaimEverywhere(qc: ReturnType<typeof useQueryClient>, name: string, claim: Claim | null) {
  qc.setQueriesData<Environment[]>({ queryKey: keys.envsAll }, (old) =>
    old?.map((e) => (e.name === name ? { ...e, claim } : e)),
  )
  qc.setQueryData<Environment>(keys.env(name), (old) => (old ? { ...old, claim } : old))
}

function useEnvMutation<TVars, TResult>(
  fn: (vars: TVars) => Promise<TResult>,
  opts: {
    optimistic?: (vars: TVars, me?: Me) => { name: string; claim: Claim | null }
    onSuccessClaim?: (vars: TVars, result: TResult) => { name: string; claim: Claim | null }
  } = {},
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onMutate: async (vars) => {
      if (!opts.optimistic) return {}
      await qc.cancelQueries({ queryKey: keys.envsAll })
      const snapshot = qc.getQueriesData({ queryKey: keys.envsAll })
      const { name, claim } = opts.optimistic(vars, qc.getQueryData<Me>(keys.me))
      const single = qc.getQueryData(keys.env(name))
      setClaimEverywhere(qc, name, claim)
      return { snapshot, single, name }
    },
    onError: (_err, _vars, ctx) => {
      if (ctx && 'snapshot' in ctx && ctx.snapshot) {
        ctx.snapshot.forEach(([key, data]) => qc.setQueryData(key, data))
        qc.setQueryData(keys.env(ctx.name!), ctx.single)
      }
    },
    onSuccess: (result, vars) => {
      if (opts.onSuccessClaim) {
        const { name, claim } = opts.onSuccessClaim(vars, result)
        setClaimEverywhere(qc, name, claim)
      }
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: keys.envsAll })
      qc.invalidateQueries({ queryKey: ['environment'] })
    },
  })
}

export function useClaim() {
  return useEnvMutation(
    ({ name, ...body }: ClaimRequest & { name: string }) =>
      post<Claim>(`/api/environments/${encodeURIComponent(name)}/claim`, body),
    { onSuccessClaim: (vars, claim) => ({ name: vars.name, claim }) },
  )
}

export function useExtend() {
  return useEnvMutation(
    ({ name, durationMinutes }: { name: string; durationMinutes: number }) =>
      post<Claim>(`/api/environments/${encodeURIComponent(name)}/extend`, { durationMinutes }),
    { onSuccessClaim: (vars, claim) => ({ name: vars.name, claim }) },
  )
}

export function useRelease() {
  return useEnvMutation(
    ({ name }: { name: string }) => post<void>(`/api/environments/${encodeURIComponent(name)}/release`),
    { optimistic: ({ name }) => ({ name, claim: null }) },
  )
}

export function useUpdateMembers() {
  return useEnvMutation(
    ({ name, members }: { name: string; members: string[] }) =>
      put<Claim>(`/api/environments/${encodeURIComponent(name)}/members`, { members }),
    { onSuccessClaim: (vars, claim) => ({ name: vars.name, claim }) },
  )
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
    onSuccess: () => {
      qc.clear()
      window.location.href = '/'
    },
  })
}
