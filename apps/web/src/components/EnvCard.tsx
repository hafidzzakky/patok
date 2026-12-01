import { Link } from 'react-router-dom'
import { useExtend, useRelease } from '../api/queries'
import type { Environment, User } from '../api/types'
import { ago, clock, formatDuration, remaining } from '../lib/time'

export type EnvStatus = 'free' | 'mine' | 'held' | 'expiring' | 'inactive'

const EXPIRING_MINUTES = 30

export function envStatus(env: Environment, me: User, now: number): EnvStatus {
  if (!env.active) return 'inactive'
  if (!env.claim) return 'free'
  if (remaining(env.claim.expiresAt, now) <= EXPIRING_MINUTES) return 'expiring'
  return env.claim.username.toLowerCase() === me.username.toLowerCase() ? 'mine' : 'held'
}

const LABEL: Record<EnvStatus, string> = {
  free: 'Kosong',
  mine: 'Punyamu',
  held: 'Dipakai',
  expiring: 'Hampir habis',
  inactive: 'Nonaktif',
}

interface Props {
  env: Environment
  me: User
  now: number
  onClaim: (name: string) => void
}

export function EnvCard({ env, me, now, onClaim }: Props) {
  const status = envStatus(env, me, now)
  const extend = useExtend()
  const release = useRelease()
  const isMine = env.claim?.username.toLowerCase() === me.username.toLowerCase()
  const canManage = isMine || me.isAdmin
  const error = extend.error ?? release.error

  return (
    <article className={`card status-${status}`}>
      <header className="card-head">
        <Link to={`/env/${env.name}`} className="env-name">
          {env.name}
        </Link>
        <span className={`badge badge-${status}`}>{LABEL[status]}</span>
      </header>

      {env.claim ? (
        <dl className="facts">
          <dt>Pemakai</dt>
          <dd>
            <strong>@{env.claim.username}</strong>
            {env.claim.source === 'ci' && <span className="tag">auto dari CI</span>}
          </dd>
          <dt>Branch</dt>
          <dd className="mono">{env.claim.branch || '—'}</dd>
          <dt>Sisa</dt>
          <dd>
            {formatDuration(remaining(env.claim.expiresAt, now))}{' '}
            <span className="muted">(s/d {clock(env.claim.expiresAt)})</span>
          </dd>
          {env.claim.purpose && (
            <>
              <dt>Untuk</dt>
              <dd>{env.claim.purpose}</dd>
            </>
          )}
        </dl>
      ) : (
        <p className="muted free-text">{env.active ? 'Siap dipakai.' : 'Env ini sedang dinonaktifkan admin.'}</p>
      )}

      <p className="last-deploy small muted">
        {env.lastDeployment ? (
          <>
            Deploy terakhir: <span className="mono">{env.lastDeployment.ref || env.lastDeployment.sha.slice(0, 8)}</span>{' '}
            oleh @{env.lastDeployment.username}, {ago(env.lastDeployment.deployedAt, now)}
            {env.lastDeployment.status === 'failed' && <span className="tag tag-bad">gagal</span>}
          </>
        ) : (
          'Belum ada deploy tercatat'
        )}
      </p>

      {error && <p className="error small">{error.message}</p>}

      <footer className="row">
        {!env.claim && env.active && (
          <button className="btn primary" onClick={() => onClaim(env.name)}>
            Claim
          </button>
        )}
        {env.claim && canManage && (
          <>
            <button
              className="btn"
              disabled={extend.isPending}
              onClick={() => extend.mutate({ name: env.name, durationMinutes: 60 })}
            >
              +1 jam
            </button>
            <button
              className="btn danger"
              disabled={release.isPending}
              onClick={() => {
                const msg = isMine
                  ? `Lepas ${env.name}?`
                  : `Lepas paksa ${env.name} milik @${env.claim!.username}? Tindakan ini tercatat di audit log.`
                if (confirm(msg)) release.mutate({ name: env.name })
              }}
            >
              {isMine ? 'Lepas' : 'Lepas paksa'}
            </button>
          </>
        )}
        {env.url && (
          <a className="btn ghost" href={env.url} target="_blank" rel="noreferrer">
            Buka app ↗
          </a>
        )}
      </footer>
    </article>
  )
}
