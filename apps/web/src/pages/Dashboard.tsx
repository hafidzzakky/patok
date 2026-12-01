import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useEnvironments, useGroups } from '../api/queries'
import type { Me } from '../api/types'
import { ClaimDialog } from '../components/ClaimDialog'
import { EnvCard } from '../components/EnvCard'
import { SearchIcon } from '../components/icons'
import { envStatus, isMember, isMine, STATUS, type EnvStatus } from '../components/status'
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
    const n = (s: EnvStatus) => st.filter((x) => x === s).length
    return {
      total: active.length,
      free: n('free'),
      held: active.length - n('free'),
      mine: active.filter((e) => isMine(e, me.user) || isMember(e, me.user)).length,
      expiring: n('expiring'),
    }
  }, [envs.data, me.user, now])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (envs.data ?? []).filter(
      (e) =>
        (!group || e.group === group) &&
        (!onlyMine || isMine(e, me.user) || isMember(e, me.user)) &&
        (!q ||
          e.name.includes(q) ||
          e.claim?.username.toLowerCase().includes(q) ||
          e.claim?.branch.toLowerCase().includes(q) ||
          e.claim?.members.some((m) => m.toLowerCase().includes(q))),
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
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="skeleton h-64 rounded-box" />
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

  const summary = [
    { label: 'Kosong', value: counts.free, dot: STATUS.free.dot, of: counts.total },
    { label: 'Dipakai', value: counts.held, dot: STATUS.held.dot },
    { label: 'Punyamu', value: counts.mine, dot: STATUS.mine.dot },
    { label: 'Hampir habis', value: counts.expiring, dot: STATUS.expiring.dot },
  ]

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-6">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">Environment dev</h1>
          <p className="mt-1 text-base-content/60">
            Claim env sebelum deploy. Pipeline menolak deploy ke env milik orang lain.
          </p>
        </div>
        <dl className="grid w-full grid-cols-2 gap-x-8 gap-y-4 sm:w-auto sm:grid-cols-4">
          {summary.map((s) => (
            <div key={s.label} className="min-w-0">
              <dt className="flex items-center gap-1.5 text-[13px] text-base-content/60">
                <span className={`size-2 rounded-full ${s.dot}`} aria-hidden />
                {s.label}
              </dt>
              <dd className="tabular mt-0.5 text-2xl font-semibold">
                {s.value}
                {s.of !== undefined && <span className="text-base font-normal text-base-content/40"> / {s.of}</span>}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-b border-base-300 pb-4">
        <div role="tablist" aria-label="Group" className="flex gap-1 rounded-field bg-base-300/60 p-1">
          <GroupTab active={!group} onClick={() => setParam('group', '')}>
            Semua
          </GroupTab>
          {groups.data?.map((g) => {
            const list = envs.data!.filter((e) => e.group === g.slug && e.active)
            const free = list.filter((e) => !e.claim).length
            return (
              <GroupTab key={g.slug} active={group === g.slug} onClick={() => setParam('group', g.slug)}>
                {g.name}
                <span className="tabular text-base-content/50">
                  {free}/{list.length}
                </span>
              </GroupTab>
            )
          })}
        </div>

        <label className="input input-sm h-9 w-full bg-base-100 sm:ml-auto sm:w-72">
          <SearchIcon width={16} height={16} className="opacity-50" />
          <input
            type="search"
            placeholder="Cari env, user, atau branch"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-base-content/70">
          <input
            type="checkbox"
            className="toggle toggle-sm"
            checked={onlyMine}
            onChange={(e) => setParam('mine', e.target.checked ? '1' : '')}
          />
          Hanya punyaku
        </label>
      </div>

      {sections.length === 0 && (
        <p className="py-16 text-center text-base-content/60">Tidak ada environment yang cocok dengan filter.</p>
      )}

      {sections.map(({ group: g, envs: list }) => {
        const free = list.filter((e) => envStatus(e, me.user, now) === 'free').length
        return (
          <section key={g.slug} aria-labelledby={`g-${g.slug}`} className="space-y-4">
            <h2 id={`g-${g.slug}`} className="flex items-baseline gap-3 text-lg font-semibold">
              {g.name}
              <span className="text-sm font-normal text-base-content/50">
                {free} dari {list.length} kosong
              </span>
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {list.map((e) => (
                <EnvCard key={e.name} env={e} me={me.user} now={now} onClaim={setClaiming} />
              ))}
            </div>
          </section>
        )
      })}

      <ClaimDialog envName={claiming} policy={me.policy} onClose={() => setClaiming(null)} />
    </div>
  )
}

function GroupTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`flex h-8 items-center gap-2 rounded-[calc(var(--radius-field)-2px)] px-3 text-sm transition-colors ${
        active ? 'bg-base-100 font-medium shadow-xs' : 'text-base-content/60 hover:text-base-content'
      }`}
    >
      {children}
    </button>
  )
}
