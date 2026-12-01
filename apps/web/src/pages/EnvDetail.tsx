import { useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useEnvironment, useHistory, useUpdateMembers } from '../api/queries'
import type { Me } from '../api/types'
import { Avatar } from '../components/Avatar'
import { ClaimDialog } from '../components/ClaimDialog'
import { EnvCard } from '../components/EnvCard'
import { ArrowLeftIcon, ExternalIcon, UsersIcon } from '../components/icons'
import { Truncate } from '../components/Truncate'
import { dateTime, formatDuration, parseUsernames, useNow } from '../lib/time'

const REASON: Record<string, string> = { released: 'Dilepas', expired: 'Habis waktu', admin: 'Dilepas admin' }

export function EnvDetail({ me }: { me: Me }) {
  const { name = '' } = useParams()
  const now = useNow()
  const env = useEnvironment(name)
  const history = useHistory(name)
  const [claiming, setClaiming] = useState<string | null>(null)

  if (env.isPending) return <div className="skeleton h-64 rounded-box" />
  if (env.error)
    return (
      <div role="alert" className="alert alert-error">
        {env.error.message}
      </div>
    )

  const e = env.data
  const canEditMembers =
    !!e.claim && (e.claim.username.toLowerCase() === me.user.username.toLowerCase() || me.user.isAdmin)

  return (
    <div className="space-y-10">
      <div className="enter min-w-0">
        <Link
          to={`/?group=${e.group}`}
          className="inline-flex items-center gap-1.5 text-sm text-base-content/60 hover:text-base-content"
        >
          <ArrowLeftIcon width={16} height={16} /> {e.groupName}
        </Link>
        <h1 className="mt-2 truncate text-2xl font-semibold tracking-tight sm:text-[28px]" title={e.name}>
          {e.name}
        </h1>
      </div>

      <div className="enter grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]" style={{ '--i': 2 } as CSSProperties}>
        <EnvCard env={e} me={me.user} now={now} onClaim={setClaiming} />
        <div className="rounded-box border border-base-300 bg-base-100 p-5">
          <h2 className="text-base font-semibold">Info</h2>
          <dl className="mt-4 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-3 text-sm">
            <dt className="text-base-content/60">Group</dt>
            <dd className="min-w-0">{e.groupName}</dd>
            <dt className="text-base-content/60">Namespace</dt>
            <dd className="min-w-0">
              <Truncate text={e.namespace || '—'} className="font-mono text-[13px]" />
            </dd>
            <dt className="text-base-content/60">URL</dt>
            <dd className="min-w-0">
              {e.url ? (
                <a className="flex min-w-0 items-center gap-1 text-primary hover:underline" href={e.url} target="_blank" rel="noreferrer">
                  <Truncate text={e.url} />
                  <ExternalIcon width={14} height={14} className="shrink-0" />
                </a>
              ) : (
                '—'
              )}
            </dd>
            {e.description && (
              <>
                <dt className="text-base-content/60">Catatan</dt>
                <dd className="min-w-0">
                  <Truncate text={e.description} lines={2} />
                </dd>
              </>
            )}
          </dl>
          {canEditMembers && <MembersEditor key={e.claim!.id} envName={e.name} members={e.claim!.members} />}
        </div>
      </div>

      <Section title="Riwayat deploy" empty="Belum ada deploy tercatat." count={history.data?.deployments.length}>
        <table className="table table-fixed">
          <colgroup>
            <col className="w-36" />
            <col className="w-40" />
            <col />
            <col />
            <col className="w-28" />
            <col className="w-28" />
          </colgroup>
          <thead>
            <tr>
              <th>Waktu</th>
              <th>Oleh</th>
              <th>Project</th>
              <th>Ref</th>
              <th>Commit</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {history.data?.deployments.map((d) => (
              <tr key={d.id}>
                <td className="tabular whitespace-nowrap text-base-content/70">{dateTime(d.deployedAt)}</td>
                <td>
                  <div className="flex min-w-0 items-center gap-2">
                    <Avatar username={d.username} size="sm" />
                    <Truncate text={`@${d.username}`} />
                  </div>
                </td>
                <td>
                  <Truncate text={d.project || '—'} className="font-mono text-[13px]" />
                </td>
                <td>
                  <Truncate text={d.ref || '—'} className="font-mono text-[13px]" />
                </td>
                <td className="font-mono text-[13px]">
                  {d.pipelineUrl ? (
                    <a className="text-primary hover:underline" href={d.pipelineUrl} target="_blank" rel="noreferrer" title="Buka pipeline">
                      {d.sha.slice(0, 8) || 'pipeline'}
                    </a>
                  ) : (
                    d.sha.slice(0, 8) || '—'
                  )}
                </td>
                <td className="whitespace-nowrap">
                  <Dot className={d.status === 'failed' ? 'bg-error' : 'bg-success'} />
                  {d.status === 'failed' ? 'Gagal' : 'Sukses'}
                  {d.forced && <span className="text-warning"> · force</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Riwayat claim" empty="Belum pernah di-claim." count={history.data?.claims.length}>
        <table className="table table-fixed">
          <colgroup>
            <col className="w-36" />
            <col className="w-40" />
            <col />
            <col />
            <col className="w-32" />
            <col className="w-36" />
          </colgroup>
          <thead>
            <tr>
              <th>Mulai</th>
              <th>Oleh</th>
              <th>Branch</th>
              <th>Keperluan · tim</th>
              <th>Lama</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {history.data?.claims.map((c) => {
              const active = !c.releasedAt
              const end = c.releasedAt ?? (c.expiresAt === null ? new Date(now).toISOString() : c.expiresAt)
              const mins = (new Date(end).getTime() - new Date(c.startedAt).getTime()) / 60_000
              const detail = [c.purpose, c.members.length ? `tim: @${c.members.join(', @')}` : ''].filter(Boolean).join(' · ')
              return (
                <tr key={c.id}>
                  <td className="tabular whitespace-nowrap text-base-content/70">{dateTime(c.startedAt)}</td>
                  <td>
                    <div className="flex min-w-0 items-center gap-2">
                      <Avatar username={c.username} size="sm" />
                      <Truncate text={`@${c.username}${c.source === 'ci' ? ' (via CI)' : ''}`} />
                    </div>
                  </td>
                  <td>
                    <Truncate text={c.branch || '—'} className="font-mono text-[13px]" />
                  </td>
                  <td>
                    <Truncate text={detail || '—'} className="text-base-content/80" />
                  </td>
                  <td className="tabular">
                    <Truncate text={formatDuration(mins)} />
                    {c.expiresAt === null && <span className="block text-xs text-base-content/50">tanpa batas</span>}
                  </td>
                  <td className="whitespace-nowrap">
                    {active ? (
                      <>
                        <Dot className="bg-primary" />
                        <span className="font-medium text-primary">Aktif</span>
                      </>
                    ) : (
                      <>
                        <Dot className={c.releaseReason === 'admin' ? 'bg-error' : 'bg-base-content/30'} />
                        {REASON[c.releaseReason ?? ''] ?? c.releaseReason}
                      </>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Section>

      <ClaimDialog envName={claiming} policy={me.policy} onClose={() => setClaiming(null)} />
    </div>
  )
}

function Dot({ className }: { className: string }) {
  return <span className={`mr-2 inline-block size-2 rounded-full align-middle ${className}`} aria-hidden />
}

function Section({ title, empty, count, children }: { title: string; empty: string; count?: number; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {count ? (
        <div className="overflow-x-auto rounded-box border border-base-300 bg-base-100">
          <div className="min-w-[760px]">{children}</div>
        </div>
      ) : (
        <p className="rounded-box border border-dashed border-base-300 p-8 text-center text-sm text-base-content/60">
          {empty}
        </p>
      )}
    </section>
  )
}

function MembersEditor({ envName, members }: { envName: string; members: string[] }) {
  const update = useUpdateMembers()
  const [draft, setDraft] = useState(members.join(', '))
  const dirty = parseUsernames(draft).join(',') !== members.join(',')

  return (
    <form
      className="mt-5 space-y-2 border-t border-base-300 pt-5"
      onSubmit={(ev) => {
        ev.preventDefault()
        update.mutate({ name: envName, members: parseUsernames(draft) })
      }}
    >
      <label htmlFor="members" className="flex items-center gap-2 text-sm font-medium">
        <UsersIcon width={16} height={16} /> Anggota tim yang boleh deploy
      </label>
      <div className="flex gap-2">
        <input
          id="members"
          className="input w-full"
          value={draft}
          onChange={(ev) => setDraft(ev.target.value)}
          placeholder="budi, citra"
        />
        <button className="btn btn-primary" disabled={!dirty || update.isPending}>
          {update.isPending && <span className="loading loading-spinner loading-xs" />}
          Simpan
        </button>
      </div>
      {update.error && <p className="text-sm text-error">{update.error.message}</p>}
      {update.isSuccess && !dirty && <p className="text-sm text-success">Anggota tersimpan.</p>}
    </form>
  )
}
