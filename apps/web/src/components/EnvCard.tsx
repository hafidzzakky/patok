import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useExtend, useRelease } from '../api/queries'
import type { Environment, User } from '../api/types'
import { ago, clock, formatDuration, remaining } from '../lib/time'
import { Avatar } from './Avatar'
import { BranchIcon, ClockIcon, ExternalIcon, RocketIcon, UsersIcon } from './icons'
import { envStatus, isMember, isMine } from './status'
import { StatusLabel } from './StatusLabel'
import { Truncate } from './Truncate'

interface Props {
  env: Environment
  me: User
  now: number
  onClaim: (name: string) => void
}

/** One line of the card: a muted icon and a value that is cut with an ellipsis when long. */
function Row({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 text-sm">
      <span className="shrink-0 text-base-content/40">{icon}</span>
      <div className="flex min-w-0 flex-1 items-center gap-1.5">{children}</div>
    </div>
  )
}

export function EnvCard({ env, me, now, onClaim }: Props) {
  const status = envStatus(env, me, now)
  const extend = useExtend()
  const release = useRelease()
  const mine = isMine(env, me)
  const canManage = mine || me.isAdmin
  const error = extend.error ?? release.error
  const claim = env.claim
  const indefinite = !!claim && claim.expiresAt === null
  const label = status === 'mine' && !mine && isMember(env, me) ? 'Timmu' : undefined
  const deploy = env.lastDeployment

  return (
    <article
      className={`card h-full min-w-0 border border-base-300 bg-base-100 transition duration-150 hover:-translate-y-0.5 hover:border-base-content/20 ${
        status === 'inactive' ? 'opacity-60' : ''
      }`}
    >
      <div className="card-body gap-0 p-5">
        <header className="flex min-w-0 items-start justify-between gap-3">
          <div className="min-w-0">
            <Link
              to={`/env/${env.name}`}
              className="block truncate text-base font-semibold tracking-tight hover:underline"
              title={env.name}
            >
              {env.name}
            </Link>
            {env.namespace && env.namespace !== env.name && (
              <Truncate text={`ns/${env.namespace}`} className="font-mono text-xs text-base-content/50" />
            )}
          </div>
          <StatusLabel status={status} label={label} />
        </header>

        <div className="mt-4 flex min-h-[7.5rem] flex-col gap-2.5">
          {claim ? (
            <>
              <div className="flex min-w-0 items-center gap-2.5">
                <Avatar username={claim.username} size="sm" />
                <Truncate text={`@${claim.username}`} className="text-sm font-medium" />
                {claim.source === 'ci' && <span className="shrink-0 text-xs text-base-content/50">via CI</span>}
              </div>
              <Row icon={<BranchIcon width={15} height={15} />}>
                <Truncate text={claim.branch || '—'} className="font-mono text-[13px] text-base-content/80" />
              </Row>
              <Row icon={<ClockIcon width={15} height={15} />}>
                {indefinite ? (
                  <Truncate
                    text={`Tanpa batas, sejak ${ago(claim.startedAt, now)}`}
                    className="text-base-content/80"
                  />
                ) : (
                  <span className={`tabular truncate ${status === 'expiring' ? 'font-medium text-warning' : 'text-base-content/80'}`}>
                    {formatDuration(remaining(claim.expiresAt, now))} lagi{' '}
                    <span className="text-base-content/50">· s/d {clock(claim.expiresAt!)}</span>
                  </span>
                )}
              </Row>
              {claim.members.length > 0 && (
                <Row icon={<UsersIcon width={15} height={15} />}>
                  <Truncate text={`@${claim.members.join(', @')}`} className="text-base-content/80" />
                </Row>
              )}
              {claim.purpose && (
                <Truncate text={claim.purpose} lines={2} className="mt-0.5 text-sm text-base-content/70" as="p" />
              )}
            </>
          ) : (
            <p className="my-auto text-sm text-base-content/60">
              {env.active ? 'Kosong, siap dipakai.' : 'Dinonaktifkan admin.'}
            </p>
          )}
        </div>

        <div className="mt-4 flex min-w-0 items-center gap-2 border-t border-base-300 pt-3 text-xs text-base-content/55">
          <RocketIcon width={14} height={14} className="shrink-0" />
          {deploy ? (
            <Truncate
              text={`${deploy.ref || deploy.sha.slice(0, 8)} oleh @${deploy.username}, ${ago(deploy.deployedAt, now)}${
                deploy.status === 'failed' ? ' (gagal)' : ''
              }${deploy.forced ? ' (force)' : ''}`}
            >
              <span className="font-mono text-base-content/75">{deploy.ref || deploy.sha.slice(0, 8)}</span> · @
              {deploy.username} · {ago(deploy.deployedAt, now)}
              {deploy.status === 'failed' && <span className="text-error"> · gagal</span>}
              {deploy.forced && <span className="text-warning"> · force</span>}
            </Truncate>
          ) : (
            <span>Belum ada deploy</span>
          )}
        </div>

        {error && <p className="mt-3 text-sm text-error">{error.message}</p>}

        <div className="mt-4 flex items-center gap-2">
          {!claim && env.active && (
            <button className="btn btn-primary btn-sm" onClick={() => onClaim(env.name)}>
              Claim
            </button>
          )}
          {claim && canManage && (
            <>
              {!indefinite && (
                <button
                  className="btn btn-sm btn-outline border-base-300 font-medium hover:border-base-content/30 hover:bg-base-200 hover:text-base-content"
                  disabled={extend.isPending}
                  onClick={() => extend.mutate({ name: env.name, durationMinutes: 60 })}
                >
                  {extend.isPending && <span className="loading loading-spinner loading-xs" />}
                  Tambah 1 jam
                </button>
              )}
              <button
                className="btn btn-ghost btn-sm text-error"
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
            <a
              className="btn btn-ghost btn-sm btn-square ml-auto"
              href={env.url}
              target="_blank"
              rel="noreferrer"
              title={`Buka ${env.url}`}
              aria-label={`Buka aplikasi ${env.name}`}
            >
              <ExternalIcon width={16} height={16} />
            </a>
          )}
        </div>
      </div>
    </article>
  )
}
