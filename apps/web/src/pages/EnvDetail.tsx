import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useEnvironment, useHistory } from '../api/queries'
import type { Me } from '../api/types'
import { ClaimDialog } from '../components/ClaimDialog'
import { EnvCard } from '../components/EnvCard'
import { dateTime, formatDuration, useNow } from '../lib/time'

const REASON: Record<string, string> = { released: 'dilepas', expired: 'habis waktu', admin: 'dilepas admin' }

export function EnvDetail({ me }: { me: Me }) {
  const { name = '' } = useParams()
  const now = useNow()
  const env = useEnvironment(name)
  const history = useHistory(name)
  const [claiming, setClaiming] = useState<string | null>(null)

  if (env.isPending) return <p className="muted">Memuat…</p>
  if (env.error) return <p className="error">{env.error.message}</p>

  const e = env.data
  return (
    <div className="stack">
      <p>
        <Link to={`/?group=${e.group}`}>← {e.groupName}</Link>
      </p>
      <div className="detail-head">
        <EnvCard env={e} me={me.user} now={now} onClaim={setClaiming} />
        <dl className="facts panel">
          <dt>Group</dt>
          <dd>{e.groupName}</dd>
          <dt>Namespace</dt>
          <dd className="mono">{e.namespace || '—'}</dd>
          <dt>URL</dt>
          <dd>{e.url ? <a href={e.url}>{e.url}</a> : '—'}</dd>
          {e.description && (
            <>
              <dt>Catatan</dt>
              <dd>{e.description}</dd>
            </>
          )}
        </dl>
      </div>

      <section className="section">
        <h2>Riwayat deploy</h2>
        {history.data?.deployments.length ? (
          <div className="table-wrap">
            <table>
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
                    <td>{dateTime(d.deployedAt)}</td>
                    <td>@{d.username}</td>
                    <td className="mono">{d.project || '—'}</td>
                    <td className="mono">{d.ref || '—'}</td>
                    <td className="mono">
                      {d.pipelineUrl ? (
                        <a href={d.pipelineUrl} target="_blank" rel="noreferrer">
                          {d.sha.slice(0, 8) || 'pipeline'}
                        </a>
                      ) : (
                        d.sha.slice(0, 8) || '—'
                      )}
                    </td>
                    <td>
                      {d.status === 'failed' ? <span className="tag tag-bad">gagal</span> : 'sukses'}
                      {d.forced && <span className="tag tag-bad">force</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">Belum ada deploy tercatat.</p>
        )}
      </section>

      <section className="section">
        <h2>Riwayat claim</h2>
        {history.data?.claims.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Mulai</th>
                  <th>Oleh</th>
                  <th>Branch</th>
                  <th>Lama</th>
                  <th>Selesai</th>
                </tr>
              </thead>
              <tbody>
                {history.data.claims.map((c) => {
                  const end = c.releasedAt ?? c.expiresAt
                  const mins = (new Date(end).getTime() - new Date(c.startedAt).getTime()) / 60_000
                  return (
                    <tr key={c.id}>
                      <td>{dateTime(c.startedAt)}</td>
                      <td>
                        @{c.username} {c.source === 'ci' && <span className="tag">CI</span>}
                      </td>
                      <td className="mono">{c.branch || '—'}</td>
                      <td>{formatDuration(mins)}</td>
                      <td>{c.releasedAt ? `${REASON[c.releaseReason ?? ''] ?? c.releaseReason}` : 'aktif'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">Belum pernah di-claim.</p>
        )}
      </section>

      <ClaimDialog envName={claiming} policy={me.policy} onClose={() => setClaiming(null)} />
    </div>
  )
}
