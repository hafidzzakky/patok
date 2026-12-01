import { useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useEnvironments, useGroups } from '../api/queries'
import type { Me } from '../api/types'
import { ClaimDialog } from '../components/ClaimDialog'
import { EnvCard } from '../components/EnvCard'
import { AlertIcon, ClockIcon, LockIcon, SearchIcon, ServerIcon, UnlockIcon } from '../components/icons'
import { envStatus, isMine } from '../components/status'
import { useNow } from '../lib/time'

export function Dashboard({ me }: { me: Me }) {
  const [params, setParams] = useSearchParams()
  const group = params.get('group') ?? ''
  const onlyMine = params.get('mine') === '1'
  const [query, setQuery] = useState('')
  const now = useNow()
  const [claiming, setClaiming] = useState<string | null>(null)

  const groups = useGroups()
  const envs = useEnvironments()

  const counts = useMemo(() => {
    const active = (envs.data ?? []).filter((e) => e.active)
    const st = active.map((e) => envStatus(e, me.user, now))
    return {
      total: active.length,
      free: st.filter((s) => s === 'free').length,
      held: st.filter((s) => s !== 'free').length,
      mine: active.filter((e) => isMine(e, me.user)).length,
      expiring: st.filter((s) => s === 'expiring').length,
    }
  }, [envs.data, me.user, now])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (envs.data ?? []).filter(
      (e) =>
        (!group || e.group === group) &&
        (!onlyMine || isMine(e, me.user)) &&
        (!q ||
          e.name.includes(q) ||
          e.claim?.username.toLowerCase().includes(q) ||
          e.claim?.branch.toLowerCase().includes(q)),
    )
  }, [envs.data, group, onlyMine, query, me.user])

  const sections = useMemo(
    () =>
      (groups.data ?? [])
        .map((g) => ({ group: g, envs: visible.filter((e) => e.group === g.slug) }))
        .filter((s) => s.envs.length > 0),
    [visible, groups.data],
  )

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  if (envs.isPending || groups.isPending) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="skeleton h-56 rounded-box" />
        ))}
      </div>
    )
  }
  if (envs.error) {
    return (
      <div role="alert" className="alert alert-error">
        Gagal memuat environment: {envs.error.message}
      </div>
    )
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Halo, @{me.user.username} 👋</h1>
          <p className="mt-1 text-base-content/60">
            Cek env yang kosong sebelum deploy. Data diperbarui otomatis
            {envs.isFetching && <span className="loading loading-dots loading-xs ml-2 align-middle" />}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={<UnlockIcon />} tone="success" label="Kosong" value={counts.free} hint={`dari ${counts.total} env`} />
        <Stat icon={<ServerIcon />} tone="error" label="Sedang dipakai" value={counts.held} hint="oleh tim" />
        <Stat icon={<LockIcon />} tone="primary" label="Punyamu" value={counts.mine} hint={`maks ${me.policy.maxClaimsPerUserPerGroup} per group`} />
        <Stat icon={<AlertIcon />} tone="warning" label="Hampir habis" value={counts.expiring} hint="< 30 menit lagi" />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" className="tabs tabs-box bg-base-100 shadow-sm">
          <button role="tab" className={`tab ${!group ? 'tab-active' : ''}`} onClick={() => setParam('group', '')}>
            Semua
          </button>
          {groups.data?.map((g) => {
            const list = envs.data!.filter((e) => e.group === g.slug && e.active)
            const free = list.filter((e) => !e.claim).length
            return (
              <button
                key={g.slug}
                role="tab"
                className={`tab gap-2 ${group === g.slug ? 'tab-active' : ''}`}
                onClick={() => setParam('group', g.slug)}
              >
                {g.name}
                <span className={`badge badge-sm ${free > 0 ? 'badge-success badge-soft' : 'badge-ghost'}`}>
                  {free}/{list.length}
                </span>
              </button>
            )
          })}
        </div>

        <label className="input input-sm w-full bg-base-100 sm:ml-auto sm:w-64">
          <SearchIcon width={16} height={16} className="opacity-50" />
          <input type="search" placeholder="Cari env, user, branch…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <label className="label cursor-pointer gap-2 text-sm">
          <input
            type="checkbox"
            className="toggle toggle-primary toggle-sm"
            checked={onlyMine}
            onChange={(e) => setParam('mine', e.target.checked ? '1' : '')}
          />
          Hanya punyaku
        </label>
      </div>

      {sections.length === 0 && (
        <div className="rounded-box border border-dashed border-base-300 bg-base-100 p-10 text-center text-base-content/60">
          Tidak ada environment yang cocok dengan filter.
        </div>
      )}

      {sections.map(({ group: g, envs: list }) => {
        const free = list.filter((e) => envStatus(e, me.user, now) === 'free').length
        return (
          <section key={g.slug} className="space-y-4">
            <div className="flex items-center gap-3">
              <h2 className="text-lg font-semibold">{g.name}</h2>
              <span className="badge badge-ghost badge-sm">
                {free} dari {list.length} kosong
              </span>
              <div className="h-px flex-1 bg-base-300" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {list.map((e) => (
                <EnvCard key={e.name} env={e} me={me.user} now={now} onClaim={setClaiming} />
              ))}
            </div>
          </section>
        )
      })}

      <p className="flex items-center justify-center gap-2 text-xs text-base-content/50">
        <ClockIcon width={14} height={14} /> Claim dilepas otomatis saat waktunya habis
      </p>

      <ClaimDialog envName={claiming} policy={me.policy} onClose={() => setClaiming(null)} />
    </div>
  )
}

const TONE = {
  success: 'bg-success/15 text-success',
  error: 'bg-error/15 text-error',
  primary: 'bg-primary/15 text-primary',
  warning: 'bg-warning/20 text-warning',
} as const
const DOT = { success: 'bg-success', error: 'bg-error', primary: 'bg-primary', warning: 'bg-warning' } as const

function Stat({ icon, tone, label, value, hint }: { icon: ReactNode; tone: keyof typeof TONE; label: string; value: number; hint: string }) {
  return (
    <div className="flex items-center gap-4 rounded-box border border-base-300 bg-base-100 p-4 shadow-sm">
      <div className={`hidden size-11 shrink-0 place-items-center rounded-xl sm:grid ${TONE[tone]}`}>{icon}</div>
      <div className="min-w-0">
        <p className="text-sm text-base-content/60">
          <span className={`mr-1.5 inline-block size-2 rounded-full sm:hidden ${DOT[tone]}`} />
          {label}
        </p>
        <p className="text-2xl font-bold leading-tight">{value}</p>
        <p className="text-xs text-base-content/50">{hint}</p>
      </div>
    </div>
  )
}
