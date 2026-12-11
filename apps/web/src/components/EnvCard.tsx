import { useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useExtend, useRelease, useSessionExtend, useSessionRelease } from '../api/queries'
import type { Environment, User } from '../api/types'
import { ago, clock, formatDuration, formatShort, remaining } from '../lib/time'
import { Avatar } from './Avatar'
import { Topo, Watermark } from './CardOrnaments'
import { useChanged } from '../lib/motion'
import { AlertIcon, BranchIcon, ClockIcon, ExternalIcon, LockIcon, PlusIcon, RocketIcon, ServerIcon, UnlockIcon, UsersIcon } from './icons'
import { KindBadge } from './KindBadge'
import { QueueButton } from './QueueButton'
import { TicketField, TicketLink, hasTicket, ticketOf } from './Ticket'
import {
  canDeploy,
  dirtyServices,
  envStatus,
  freeLanes,
  holds,
  isFE,
  laneOf,
  scopeName as scopeOf,
  serviceClaims,
  sessionCanDeploy,
  sessionExpiring,
  sessions,
  STATUS,
  wholeClaim,
} from './status'
import { useToast } from './Toast'
import { StatusLabel } from './StatusLabel'
import { Truncate } from './Truncate'

interface Props {
  env: Environment
  me: User
  now: number
  onClaim: (env: Environment) => void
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
  const claim = wholeClaim(env)
  const services = serviceClaims(env)
  const held = sessions(services)
  // My own session here: I can add or change its ticket right from the card.
  const myHeld = held.find((x) => x.username.toLowerCase() === me.username.toLowerCase())
  const [editingTicket, setEditingTicket] = useState(false)
  const mySession = held.find((x) => x.username.toLowerCase() === me.username.toLowerCase())
  const sExtend = useSessionExtend()
  const sRelease = useSessionRelease()
  const dirty = claim ? [] : dirtyServices(env)
  const mine = !!claim && holds(claim, me)
  const canManage = !!claim && (mine || me.isAdmin)
  const error = extend.error ?? release.error ?? sExtend.error ?? sRelease.error
  const indefinite = !!claim && claim.expiresAt === null
  const label =
    status === 'mine' && claim && !mine ? 'Timmu' : status === 'mine' && !claim ? 'Service-mu' : undefined
  const deploy = env.lastDeployment
  const toast = useToast()
  const navigate = useNavigate()
  // The whole card opens the env's detail page, except clicks on its own controls (buttons, links,
  // the ticket editor), clicks from portals rendered inside it, and drags that select text.
  const openDetail = (e: MouseEvent<HTMLElement>) => {
    const t = e.target as HTMLElement
    if (!e.currentTarget.contains(t)) return
    if (t.closest('a, button, input, textarea, select, label, summary, [role="button"], [contenteditable]')) return
    if (window.getSelection()?.toString()) return
    if (e.metaKey || e.ctrlKey || e.button === 1) window.open(`/env/${env.name}`, '_blank')
    else navigate(`/env/${env.name}`)
  }
  // Flash once when the holders change (claimed, released, or a teammate's change arriving by refetch).
  const flash = useChanged(`${env.claims.map((c) => c.id).join(',') || 'free'}:${env.active}`)
  const scopeName = claim ? claim.service ? `${env.name} (${claim.service.name})` : env.name : env.name

  // The ticket divider's holes and the watermark line up with the dashed rule, wherever the
  // content above it ends; measure it and hand the offset to CSS.
  const cardRef = useRef<HTMLElement>(null)
  const ruleRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const card = cardRef.current
    const rule = ruleRef.current
    if (!card || !rule) return
    const place = () => card.style.setProperty('--notch-y', `${rule.getBoundingClientRect().top - card.getBoundingClientRect().top}px`)
    place()
    const ro = new ResizeObserver(place)
    ro.observe(card)
    return () => ro.disconnect()
  }, [])

  const total =
    claim?.expiresAt != null ? (new Date(claim.expiresAt).getTime() - new Date(claim.startedAt).getTime()) / 60_000 : 0
  const pct = claim?.expiresAt != null && total > 0 ? Math.max(3, Math.min(100, (remaining(claim.expiresAt, now) / total) * 100)) : 0

  return (
    <article
      ref={cardRef}
      data-status={status}
      onClick={openDetail}
      className={`surface env-card card-lift card h-full min-w-0 cursor-pointer ${status === 'inactive' ? 'opacity-60' : ''} ${
        flash ? 'state-flash' : ''
      }`}
      style={{ '--flash': STATUS[status].flash, '--tint': STATUS[status].flash } as CSSProperties}
    >
      <Topo seed={env.name} />
      <Watermark name={env.name} />
      <span className="ticket-hole ticket-hole--l" aria-hidden />
      <span className="ticket-hole ticket-hole--r" aria-hidden />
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

        <div key={env.claims.map((c) => c.id).join(',') || 'free'} className="swap-in mt-4 flex min-h-[7.5rem] flex-col gap-2.5">
          {claim ? (
            <>
              <div className="flex min-w-0 items-center gap-2.5">
                <Avatar username={claim.username} size="sm" ring={STATUS[status].dot} />
                <Truncate text={`@${claim.username}`} className="text-sm font-medium" />
                {claim.source === 'ci' && <span className="shrink-0 text-xs text-base-content/50">via CI</span>}
              </div>
              {claim.service && (
                <Row icon={<ServerIcon width={15} height={15} />}>
                  <Truncate text={`${claim.service.name} · seluruh env`} className="text-base-content/80" />
                </Row>
              )}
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
                  <div className="min-w-0 flex-1">
                    <span className={`tabular block truncate ${status === 'expiring' ? 'font-medium text-warning' : 'text-base-content/80'}`}>
                      {formatDuration(remaining(claim.expiresAt, now))} lagi{' '}
                      <span className="text-base-content/50">· s/d {clock(claim.expiresAt!)}</span>
                    </span>
                    <div className="time-bar mt-1.5" role="presentation">
                      <span style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                )}
              </Row>
              {claim.members.length > 0 && (
                <Row icon={<UsersIcon width={15} height={15} />}>
                  <Truncate text={`@${claim.members.join(', @')}`} className="text-base-content/80" />
                </Row>
              )}
              {(hasTicket(ticketOf(claim)) || mine) && (
                <div className="flex min-w-0">
                  <TicketField env={env.name} holder={claim.username} ticket={ticketOf(claim)} canEdit={mine} />
                </div>
              )}
              {claim.purpose && (
                <Truncate text={claim.purpose} lines={2} className="mt-0.5 text-sm text-base-content/70" as="p" />
              )}
            </>
          ) : services.length > 0 ? (
            <>
              <p className="grow-0 text-xs font-medium text-base-content/55">
                {services.length} service dipakai{held.length > 1 ? ` oleh ${held.length} orang` : ''} · {freeLanes(env)}
              </p>
              <ul className="space-y-2">
                {held.slice(0, 3).map((x) => (
                  <li key={x.username} className="flex min-w-0 items-center gap-2.5 text-sm">
                    <Avatar username={x.username} size="sm" ring={sessionCanDeploy(x, me) ? 'bg-primary' : undefined} />
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Truncate text={x.names.join(', ')} className="font-medium" />
                        {x.claims.some((c) => laneOf(c) === 'be') && <KindBadge kind="be" />}
                        {x.claims.some(isFE) && <KindBadge kind="fe" />}
                      </div>
                      <Truncate
                        text={`@${x.username}${x.branches.length ? ` · ${x.branches.join(', ')}` : ''}`}
                        className="text-xs text-base-content/55"
                      />
                      {hasTicket(x.ticket) && x !== myHeld && (
                        <div className="mt-1 flex min-w-0">
                          <TicketLink ticket={x.ticket} compact />
                        </div>
                      )}
                    </div>
                    <span
                      className={`tabular shrink-0 text-xs ${sessionExpiring(x, now) ? 'font-medium text-warning' : 'text-base-content/55'}`}
                      title={x.expiresAt ? `s/d ${clock(x.expiresAt)}` : 'tanpa batas waktu'}
                    >
                      {x.expiresAt ? formatShort(remaining(x.expiresAt, now)) : '∞'}
                    </span>
                  </li>
                ))}
              </ul>
              {myHeld && (
                <div className="flex min-w-0 items-center gap-1.5 text-xs text-base-content/55">
                  {!editingTicket && <span className="shrink-0">Tiketmu:</span>}
                  <TicketField env={env.name} holder={myHeld.username} ticket={myHeld.ticket} canEdit onEditing={setEditingTicket} />
                </div>
              )}
              {held.length > 3 && (
                <Link to={`/env/${env.name}`} className="text-xs text-primary hover:underline">
                  +{held.length - 3} orang lainnya
                </Link>
              )}
            </>
          ) : (
            <div className="my-auto flex items-center gap-3 text-sm text-base-content/60">
              <span
                className={`grid size-9 place-items-center rounded-full ${env.active ? 'bg-success/12 text-success' : 'bg-base-200'}`}
                aria-hidden
              >
                {env.active ? <UnlockIcon width={17} height={17} /> : <LockIcon width={17} height={17} />}
              </span>
              {env.active ? 'Kosong, siap dipakai.' : 'Dinonaktifkan admin.'}
            </div>
          )}
        </div>

        <div ref={ruleRef} className="ticket-rule -mx-5 mt-4" aria-hidden />
        <div className="flex min-w-0 items-center gap-2 pt-3 text-xs text-base-content/55">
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
        {env.queue.length > 0 && (
          <p className="mt-1.5 flex min-w-0 items-center gap-2 text-xs text-base-content/55">
            <ClockIcon width={14} height={14} className="shrink-0" />
            <Truncate
              text={`${env.queue.length} antre: @${[...new Set(env.queue.map((q) => q.username))].join(', @')}`}
            />
          </p>
        )}
        {dirty.length > 0 && (
          <Link
            to={`/env/${env.name}#versi`}
            className="mt-1.5 flex min-w-0 items-center gap-2 text-xs text-warning hover:underline"
            title={dirty.map((r) => `${r.name}: ${r.deploy.ref}`).join('\n')}
          >
            <AlertIcon width={14} height={14} className="shrink-0" />
            <Truncate
              text={
                dirty.length === 1
                  ? `${dirty[0].name} masih di ${dirty[0].deploy.ref}`
                  : `${dirty.length} service masih di branch fitur`
              }
            />
          </Link>
        )}

        {error && <p className="mt-3 text-sm text-error">{error.message}</p>}

        <div className="mt-4 flex items-center gap-2">
          {!claim && env.active && mySession && (
            <>
              {mySession.timed && (
                <button
                  className="btn h-11 flex-1 whitespace-nowrap px-3 border-base-300 bg-base-100 font-medium hover:border-base-content/30 hover:bg-base-200"
                  disabled={sExtend.isPending}
                  onClick={() =>
                    sExtend.mutate(
                      { name: env.name, durationMinutes: 60 },
                      { onSuccess: (cs) => toast(`${scopeOf(env.name, mySession.names)} diperpanjang sampai ${clock(cs[0].expiresAt!)}`) },
                    )
                  }
                >
                  {sExtend.isPending ? <span className="loading loading-spinner loading-xs" /> : <PlusIcon width={16} height={16} className="btn-nudge" />}
                  1 jam
                </button>
              )}
              <button
                className="btn h-11 flex-1 whitespace-nowrap px-3 border-error/25 bg-base-100 text-error hover:border-error/50 hover:bg-[color-mix(in_oklch,var(--color-error)_8%,var(--color-base-100))]"
                disabled={sRelease.isPending}
                onClick={() => {
                  const what = scopeOf(env.name, mySession.names)
                  if (confirm(`Lepas ${what}?`))
                    sRelease.mutate({ name: env.name, holder: me.username }, { onSuccess: () => toast(`${what} dilepas`) })
                }}
              >
                {sRelease.isPending && <span className="loading loading-spinner loading-xs" />}
                Lepas{mySession.claims.length > 1 ? ` ${mySession.claims.length}` : ''}
              </button>
              <button
                className="btn btn-square h-11 w-11 shrink-0 border-base-300 bg-base-100 hover:border-base-content/30 hover:bg-base-200"
                onClick={() => onClaim(env)}
                title="Claim lagi (tambah service BE, atau Frontend)"
                aria-label={`Claim lagi di ${env.name}`}
              >
                <PlusIcon width={17} height={17} className="btn-nudge" />
              </button>
            </>
          )}
          {!claim && env.active && !mySession && (
            <button
              className={`btn h-11 flex-1 text-[15px] ${services.length ? 'border-base-300 bg-base-100 hover:border-base-content/30 hover:bg-base-200' : 'btn-primary'}`}
              onClick={() => onClaim(env)}
            >
              <LockIcon width={17} height={17} className="btn-nudge" />
              {services.length ? 'Claim service' : 'Claim'}
            </button>
          )}
          {claim && canManage && (
            <>
              {!indefinite && (
                <button
                  className="btn h-11 flex-1 whitespace-nowrap px-3 border-base-300 bg-base-100 font-medium hover:border-base-content/30 hover:bg-base-200"
                  disabled={extend.isPending}
                  onClick={() =>
                    extend.mutate(
                      { id: claim.id, durationMinutes: 60 },
                      { onSuccess: (c) => toast(`${scopeName} diperpanjang sampai ${clock(c.expiresAt!)}`) },
                    )
                  }
                >
                  {extend.isPending ? (
                    <span className="loading loading-spinner loading-xs" />
                  ) : (
                    <PlusIcon width={16} height={16} className="btn-nudge" />
                  )}
                  1 jam
                </button>
              )}
              <button
                className="btn h-11 flex-[1.3] whitespace-nowrap px-3 border-error/25 bg-base-100 text-error hover:border-error/50 hover:bg-[color-mix(in_oklch,var(--color-error)_8%,var(--color-base-100))]"
                disabled={release.isPending}
                onClick={() => {
                  const msg = mine
                    ? `Lepas ${scopeName}?`
                    : `Lepas paksa ${scopeName} milik @${claim.username}? Tindakan ini tercatat di audit log.`
                  if (confirm(msg))
                    release.mutate({ id: claim.id }, { onSuccess: () => toast(`${scopeName} dilepas, sekarang kosong`) })
                }}
              >
                {release.isPending && <span className="loading loading-spinner loading-xs" />}
                {mine ? 'Lepas' : 'Lepas paksa'}
              </button>
            </>
          )}
          {claim && !canManage && !canDeploy(claim, me) && env.active && (
            <QueueButton
              env={env}
              me={me}
              label={env.name}
              className="btn h-11 flex-1 gap-1.5 border-base-300 bg-base-100 font-medium hover:border-base-content/30 hover:bg-base-200"
            />
          )}
          {env.url && (
            <a
              className={`btn btn-square h-11 w-11 shrink-0 border-base-300 bg-base-100 hover:border-base-content/30 hover:bg-base-200 ${
                !claim || canManage || !canDeploy(claim, me) ? '' : 'ml-auto'
              }`}
              href={env.url}
              target="_blank"
              rel="noreferrer"
              title={`Buka ${env.url}`}
              aria-label={`Buka aplikasi ${env.name}`}
            >
              <ExternalIcon width={17} height={17} className="btn-nudge" />
            </a>
          )}
        </div>
      </div>
    </article>
  )
}

