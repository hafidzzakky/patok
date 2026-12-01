import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useEnvironment, useHistory, useUpdateMembers } from '../api/queries'
import type { Me } from '../api/types'
import { Avatar } from '../components/Avatar'
import { ClaimDialog } from '../components/ClaimDialog'
import { EnvCard } from '../components/EnvCard'
import { ArrowLeftIcon, ExternalIcon, LockIcon, RocketIcon, UsersIcon } from '../components/icons'
import { dateTime, formatDuration, parseUsernames, useNow } from '../lib/time'

const REASON: Record<string, { label: string; cls: string }> = {
  released: { label: 'dilepas', cls: 'badge-ghost' },
  expired: { label: 'habis waktu', cls: 'badge-warning badge-soft' },
  admin: { label: 'dilepas admin', cls: 'badge-error badge-soft' },
}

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
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Link to={`/?group=${e.group}`} className="btn btn-ghost btn-sm -ml-3 gap-1">
          <ArrowLeftIcon width={16} height={16} /> {e.groupName}
        </Link>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{e.name}</h1>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(300px,400px)_1fr]">
        <EnvCard env={e} me={me.user} now={now} onClaim={setClaiming} />
        <div className="card border border-base-300 bg-base-100 shadow-sm">
          <div className="card-body">
            <h2 className="card-title text-base">Info environment</h2>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-3 text-sm">
              <dt className="text-base-content/60">Group</dt>
              <dd>{e.groupName}</dd>
              <dt className="text-base-content/60">Namespace</dt>
              <dd>
                <code className="rounded bg-base-200 px-1.5 py-0.5 text-xs">{e.namespace || '—'}</code>
              </dd>
              <dt className="text-base-content/60">URL</dt>
              <dd className="min-w-0 break-all">
                {e.url ? (
                  <a className="link link-primary inline-flex items-center gap-1" href={e.url} target="_blank" rel="noreferrer">
                    {e.url} <ExternalIcon width={14} height={14} />
                  </a>
                ) : (
                  '—'
                )}
              </dd>
              {e.description && (
                <>
                  <dt className="text-base-content/60">Catatan</dt>
                  <dd>{e.description}</dd>
                </>
              )}
            </dl>
            {e.claim && (e.claim.username.toLowerCase() === me.user.username.toLowerCase() || me.user.isAdmin) && (
              <MembersEditor key={e.claim.id} envName={e.name} members={e.claim.members} />
            )}
          </div>
        </div>
      </div>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <RocketIcon /> Riwayat deploy
        </h2>
        {history.data?.deployments.length ? (
          <div className="overflow-x-auto rounded-box border border-base-300 bg-base-100 shadow-sm">
            <table className="table table-zebra">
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
                {history.data.deployments.map((d) => (
                  <tr key={d.id}>
                    <td className="whitespace-nowrap">{dateTime(d.deployedAt)}</td>
                    <td>
                      <div className="flex items-center gap-2">
                        <Avatar username={d.username} size="sm" />@{d.username}
                      </div>
                    </td>
                    <td className="font-mono text-xs">{d.project || '—'}</td>
                    <td className="font-mono text-xs">{d.ref || '—'}</td>
                    <td className="font-mono text-xs">
                      {d.pipelineUrl ? (
                        <a className="link link-primary" href={d.pipelineUrl} target="_blank" rel="noreferrer">
                          {d.sha.slice(0, 8) || 'pipeline'}
                        </a>
                      ) : (
                        d.sha.slice(0, 8) || '—'
                      )}
                    </td>
                    <td className="space-x-1 whitespace-nowrap">
                      {d.status === 'failed' ? (
                        <span className="badge badge-error badge-soft badge-sm">gagal</span>
                      ) : (
                        <span className="badge badge-success badge-soft badge-sm">sukses</span>
                      )}
                      {d.forced && <span className="badge badge-warning badge-sm">force</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty text="Belum ada deploy tercatat." />
        )}
      </section>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <LockIcon /> Riwayat claim
        </h2>
        {history.data?.claims.length ? (
          <ul className="timeline timeline-vertical timeline-compact">
            {history.data.claims.map((c, i, all) => {
              const active = !c.releasedAt
              const end = c.releasedAt ?? (c.expiresAt === null ? new Date(now).toISOString() : c.expiresAt)
              const mins = (new Date(end).getTime() - new Date(c.startedAt).getTime()) / 60_000
              return (
                <li key={c.id}>
                  {i > 0 && <hr className={active ? 'bg-primary' : ''} />}
                  <div className="timeline-middle">
                    <span className={`status status-lg ${active ? 'status-primary animate-pulse' : 'status-neutral'}`} />
                  </div>
                  <div className="timeline-end mb-4 w-full rounded-box border border-base-300 bg-base-100 p-4 shadow-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <Avatar username={c.username} size="sm" />
                      <span className="font-medium">@{c.username}</span>
                      {c.source === 'ci' && <span className="badge badge-ghost badge-xs">CI</span>}
                      {active ? (
                        <span className="badge badge-primary badge-soft badge-sm">aktif</span>
                      ) : (
                        <span className={`badge badge-sm ${REASON[c.releaseReason ?? '']?.cls ?? 'badge-ghost'}`}>
                          {REASON[c.releaseReason ?? '']?.label ?? c.releaseReason}
                        </span>
                      )}
                      <span className="ml-auto text-xs text-base-content/50">{dateTime(c.startedAt)}</span>
                    </div>
                    <p className="mt-2 text-sm text-base-content/70">
                      <code className="text-xs">{c.branch || '—'}</code> ·{' '}
                      {c.expiresAt === null && (
                        <span className="badge badge-warning badge-soft badge-xs mr-1 align-middle">tanpa batas</span>
                      )}
                      {active && c.expiresAt === null ? `berjalan ${formatDuration(mins)}` : formatDuration(mins)}
                      {c.purpose && <> · {c.purpose}</>}
                      {c.members.length > 0 && <> · tim: @{c.members.join(', @')}</>}
                    </p>
                  </div>
                  {i < all.length - 1 && <hr />}
                </li>
              )
            })}
          </ul>
        ) : (
          <Empty text="Belum pernah di-claim." />
        )}
      </section>

      <ClaimDialog envName={claiming} policy={me.policy} onClose={() => setClaiming(null)} />
    </div>
  )
}

function MembersEditor({ envName, members }: { envName: string; members: string[] }) {
  const update = useUpdateMembers()
  const [draft, setDraft] = useState(members.join(', '))
  const dirty = parseUsernames(draft).join(',') !== members.join(',')

  return (
    <form
      className="mt-4 space-y-2 border-t border-dashed border-base-300 pt-4"
      onSubmit={(ev) => {
        ev.preventDefault()
        update.mutate({ name: envName, members: parseUsernames(draft) })
      }}
    >
      <p className="flex items-center gap-2 text-sm font-medium">
        <UsersIcon width={16} height={16} /> Anggota tim yang boleh deploy
      </p>
      <div className="join w-full">
        <input
          className="input join-item w-full"
          value={draft}
          onChange={(ev) => setDraft(ev.target.value)}
          placeholder="budi, citra"
          aria-label="Anggota tim"
        />
        <button className="btn btn-primary join-item" disabled={!dirty || update.isPending}>
          {update.isPending && <span className="loading loading-spinner loading-xs" />}
          Simpan
        </button>
      </div>
      {update.error && <p className="text-sm text-error">{update.error.message}</p>}
      {update.isSuccess && !dirty && <p className="text-sm text-success">Anggota tersimpan.</p>}
    </form>
  )
}

function Empty({ text }: { text: string }) {
  return (
    <div className="rounded-box border border-dashed border-base-300 bg-base-100 p-8 text-center text-sm text-base-content/60">
      {text}
    </div>
  )
}
