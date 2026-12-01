import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { useExtend, useRelease } from '../api/queries'
import type { Environment, User } from '../api/types'
import { ago, clock, formatShort, remaining } from '../lib/time'
import { Avatar } from './Avatar'
import { BranchIcon, ClockIcon, ExternalIcon, LockIcon, PlusIcon, RocketIcon, UnlockIcon } from './icons'
import { envStatus, isMine, STATUS } from './status'

interface Props {
  env: Environment
  me: User
  now: number
  onClaim: (name: string) => void
}

export function EnvCard({ env, me, now, onClaim }: Props) {
  const status = envStatus(env, me, now)
  const s = STATUS[status]
  const extend = useExtend()
  const release = useRelease()
  const mine = isMine(env, me)
  const canManage = mine || me.isAdmin
  const error = extend.error ?? release.error

  const claim = env.claim
  const left = claim ? remaining(claim.expiresAt, now) : 0
  const total = claim ? (new Date(claim.expiresAt).getTime() - new Date(claim.startedAt).getTime()) / 60_000 : 1
  const pct = Math.max(2, Math.min(100, (left / Math.max(total, 1)) * 100))

  return (
    <article
      className={`card overflow-hidden border border-base-300 bg-base-100 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${
        status === 'inactive' ? 'opacity-70' : ''
      }`}
    >
      <div className={`h-1 ${s.bar}`} />
      <div className="card-body gap-4 p-5">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Link to={`/env/${env.name}`} className="text-lg font-semibold tracking-tight hover:text-primary">
              {env.name}
            </Link>
            <p className="truncate font-mono text-xs text-base-content/50">ns/{env.namespace || env.name}</p>
          </div>
          <span className={`badge badge-soft ${s.badge} shrink-0 gap-1.5 font-medium`}>
            <span className={`status ${s.dot}`} />
            {s.label}
          </span>
        </header>

        {claim ? (
          <div className="flex items-center gap-4">
            <div
              className={`radial-progress shrink-0 bg-base-200 text-[0.7rem] font-semibold ${s.progress}`}
              style={{ '--value': pct, '--size': '4.25rem', '--thickness': '5px' } as CSSProperties}
              role="progressbar"
              aria-label="Sisa waktu claim"
              aria-valuenow={Math.round(pct)}
            >
              <span className="text-base-content">{formatShort(left)}</span>
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center gap-2">
                <Avatar username={claim.username} size="sm" />
                <span className="truncate font-medium">@{claim.username}</span>
                {claim.source === 'ci' && <span className="badge badge-ghost badge-xs">auto CI</span>}
              </div>
              <div className="flex items-center gap-1.5 text-sm text-base-content/70">
                <BranchIcon width={14} height={14} className="shrink-0" />
                <span className="truncate font-mono text-xs">{claim.branch || '—'}</span>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-base-content/60">
                <ClockIcon width={14} height={14} className="shrink-0" />s/d {clock(claim.expiresAt)}
              </div>
            </div>
          </div>
        ) : (
          <div
            className={`flex items-center gap-3 rounded-box p-3 text-sm ${
              env.active ? 'bg-success/10 text-success' : 'bg-base-200 text-base-content/60'
            }`}
          >
            {env.active ? <UnlockIcon /> : <LockIcon />}
            <span className="font-medium">{env.active ? 'Siap dipakai' : 'Dinonaktifkan admin'}</span>
          </div>
        )}

        {claim?.purpose && <p className="-mt-1 line-clamp-2 text-sm text-base-content/70">“{claim.purpose}”</p>}

        <div className="flex items-start gap-2 border-t border-dashed border-base-300 pt-3 text-xs text-base-content/60">
          <RocketIcon width={14} height={14} className="mt-0.5 shrink-0" />
          {env.lastDeployment ? (
            <span className="min-w-0">
              <span className="font-mono text-base-content/80">
                {env.lastDeployment.ref || env.lastDeployment.sha.slice(0, 8)}
              </span>{' '}
              oleh @{env.lastDeployment.username} · {ago(env.lastDeployment.deployedAt, now)}
              {env.lastDeployment.status === 'failed' && <span className="badge badge-error badge-xs ml-1">gagal</span>}
              {env.lastDeployment.forced && <span className="badge badge-warning badge-xs ml-1">force</span>}
            </span>
          ) : (
            <span>Belum ada deploy tercatat</span>
          )}
        </div>

        {error && (
          <div role="alert" className="alert alert-error alert-soft py-2 text-sm">
            {error.message}
          </div>
        )}

        <div className="card-actions items-center">
          {!claim && env.active && (
            <button className="btn btn-primary btn-sm" onClick={() => onClaim(env.name)}>
              <LockIcon width={16} height={16} />
              Claim
            </button>
          )}
          {claim && canManage && (
            <>
              <button
                className="btn btn-sm btn-soft btn-primary"
                disabled={extend.isPending}
                onClick={() => extend.mutate({ name: env.name, durationMinutes: 60 })}
              >
                {extend.isPending ? <span className="loading loading-spinner loading-xs" /> : <PlusIcon width={16} height={16} />}
                1 jam
              </button>
              <button
                className="btn btn-sm btn-ghost text-error"
                disabled={release.isPending}
                onClick={() => {
                  const msg = mine
                    ? `Lepas ${env.name}?`
                    : `Lepas paksa ${env.name} milik @${claim.username}? Tindakan ini tercatat di audit log.`
                  if (confirm(msg)) release.mutate({ name: env.name })
                }}
              >
                {mine ? 'Lepas' : 'Lepas paksa'}
              </button>
            </>
          )}
          {env.url && (
            <a className="btn btn-sm btn-ghost ml-auto" href={env.url} target="_blank" rel="noreferrer">
              Buka <ExternalIcon width={14} height={14} />
            </a>
          )}
        </div>
      </div>
    </article>
  )
}
