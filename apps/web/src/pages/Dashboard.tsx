import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useEnvironments, useGroups } from '../api/queries'
import type { Me } from '../api/types'
import { ClaimDialog } from '../components/ClaimDialog'
import { EnvCard, envStatus } from '../components/EnvCard'
import { useNow } from '../lib/time'

export function Dashboard({ me }: { me: Me }) {
  const [params, setParams] = useSearchParams()
  const group = params.get('group') ?? ''
  const onlyMine = params.get('mine') === '1'
  const now = useNow()
  const [claiming, setClaiming] = useState<string | null>(null)

  const groups = useGroups()
  const envs = useEnvironments()

  const visible = useMemo(() => {
    let list = envs.data ?? []
    if (group) list = list.filter((e) => e.group === group)
    if (onlyMine) list = list.filter((e) => e.claim?.username.toLowerCase() === me.user.username.toLowerCase())
    return list
  }, [envs.data, group, onlyMine, me.user.username])

  const sections = useMemo(() => {
    const bySlug = new Map<string, typeof visible>()
    for (const e of visible) bySlug.set(e.group, [...(bySlug.get(e.group) ?? []), e])
    return (groups.data ?? []).filter((g) => bySlug.has(g.slug)).map((g) => ({ group: g, envs: bySlug.get(g.slug)! }))
  }, [visible, groups.data])

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  if (envs.isPending || groups.isPending) return <p className="muted">Memuat environment…</p>
  if (envs.error) return <p className="error">Gagal memuat: {envs.error.message}</p>

  return (
    <>
      <div className="toolbar">
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={!group} className={!group ? 'tab on' : 'tab'} onClick={() => setParam('group', '')}>
            Semua
          </button>
          {groups.data?.map((g) => {
            const list = envs.data!.filter((e) => e.group === g.slug && e.active)
            const free = list.filter((e) => !e.claim).length
            return (
              <button
                key={g.slug}
                role="tab"
                aria-selected={group === g.slug}
                className={group === g.slug ? 'tab on' : 'tab'}
                onClick={() => setParam('group', g.slug)}
              >
                {g.name} <span className="count">{free}/{list.length} kosong</span>
              </button>
            )
          })}
        </div>
        <label className="toggle">
          <input type="checkbox" checked={onlyMine} onChange={(e) => setParam('mine', e.target.checked ? '1' : '')} />
          Hanya punyaku
        </label>
        {envs.isFetching && <span className="muted small">menyegarkan…</span>}
      </div>

      {sections.length === 0 && <p className="muted">Tidak ada environment yang cocok.</p>}

      {sections.map(({ group: g, envs: list }) => (
        <section key={g.slug} className="section">
          <h2>
            {g.name}{' '}
            <span className="muted small">
              {list.filter((e) => envStatus(e, me.user, now) === 'free').length} dari {list.length} kosong
            </span>
          </h2>
          <div className="grid">
            {list.map((e) => (
              <EnvCard key={e.name} env={e} me={me.user} now={now} onClaim={setClaiming} />
            ))}
          </div>
        </section>
      ))}

      <ClaimDialog envName={claiming} policy={me.policy} onClose={() => setClaiming(null)} />
    </>
  )
}
