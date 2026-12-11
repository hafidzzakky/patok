import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  useEnvironment,
  useExtend,
  useHistory,
  useLeaveQueue,
  useRelease,
  useServices,
  useSessionExtend,
  useSessionMembers,
  useSessionRelease,
} from '../api/queries'
import type { Claim, Deployment, Environment, History, Me, Running } from '../api/types'
import { Avatar } from '../components/Avatar'
import { Topo, Watermark } from '../components/CardOrnaments'
import { ClaimDialog } from '../components/ClaimDialog'
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  BranchIcon,
  ClockIcon,
  CopyIcon,
  ExternalIcon,
  InfinityIcon,
  LockIcon,
  PlusIcon,
  RocketIcon,
  UnlockIcon,
  UsersIcon,
  ServerIcon,
  LayersIcon,
  XIcon,
  HandoffIcon,
} from '../components/icons'
import { KindBadge } from '../components/KindBadge'
import { QueueButton } from '../components/QueueButton'
import { TicketField, hasTicket, ticketInfo, ticketOf } from '../components/Ticket'
import { Segmented } from '../components/Segmented'
import { TransferDialog } from '../components/TransferDialog'
import {
  canDeploy,
  claimName,
  envStatus,
  freeLanes,
  holds,
  laneOf,
  scopeName,
  serviceClaims,
  sessionCanDeploy,
  sessionExpiring,
  sessions,
  STATUS,
  wholeClaim,
  type Session,
} from '../components/status'
import { PeoplePicker } from '../components/Pickers'
import { StatusLabel } from '../components/StatusLabel'
import { useToast } from '../components/Toast'
import { Truncate } from '../components/Truncate'
import { useChanged, useCountTo } from '../lib/motion'
import { ago, clock, dayLabel, formatDuration, remaining, useNow } from '../lib/time'

export function EnvDetail({ me }: { me: Me }) {
  const { name = '' } = useParams()
  const now = useNow()
  const env = useEnvironment(name)
  const history = useHistory(name)
  const [claiming, setClaiming] = useState<Environment | null>(null)

  if (env.isPending)
    return (
      <div className="space-y-6">
        <div className="skeleton h-72 rounded-box" />
        <div className="skeleton h-24 rounded-box" />
      </div>
    )
  if (env.error)
    return (
      <div role="alert" className="alert alert-error">
        {env.error.message}
      </div>
    )

  const e = env.data
  return (
    <div className="space-y-6">
      <Link
        to={`/?group=${e.group}`}
        className="enter inline-flex items-center gap-1.5 text-sm text-base-content/60 transition-colors hover:text-base-content"
      >
        <ArrowLeftIcon width={16} height={16} /> {e.groupName}
      </Link>

      <Hero env={e} me={me} now={now} onClaim={() => setClaiming(e)} />

      <Stats history={history.data} now={now} />

      <Versions env={e} now={now} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Activity history={history.data} loading={history.isPending} now={now} />
        <aside className="enter space-y-6" style={{ '--i': 5 } as CSSProperties}>
          <InfoPanel env={e} />
          <QueuePanel env={e} me={me} now={now} />
          <MembersPanel env={e} me={me} />
        </aside>
      </div>

      <ClaimDialog env={claiming} me={me.user} policy={me.policy} onClose={() => setClaiming(null)} />
    </div>
  )
}

// ---------------------------------------------------------------- hero

function Hero({ env, me, now, onClaim }: { env: Environment; me: Me; now: number; onClaim: () => void }) {
  const status = envStatus(env, me.user, now)
  const claim = wholeClaim(env)
  const services = serviceClaims(env)
  const mine = !!claim && holds(claim, me.user)
  const canManage = !!claim && (mine || me.user.isAdmin)
  const indefinite = !!claim && claim.expiresAt === null
  const label = status === 'mine' && claim && !mine ? 'Timmu' : status === 'mine' && !claim ? 'Service-mu' : undefined
  const flash = useChanged(`${env.claims.map((c) => c.id).join(',') || 'free'}:${env.active}`)

  const left = claim ? remaining(claim.expiresAt, now) : 0
  const total =
    claim?.expiresAt != null ? (new Date(claim.expiresAt).getTime() - new Date(claim.startedAt).getTime()) / 60_000 : 0
  const pct = total > 0 ? Math.max(3, Math.min(100, (left / total) * 100)) : 0

  return (
    <section
      aria-label={`Status ${env.name}`}
      data-status={status}
      className={`enter surface env-card env-hero ${flash ? 'state-flash' : ''}`}
      style={{ '--i': 1, '--flash': STATUS[status].flash, '--tint': STATUS[status].flash } as CSSProperties}
    >
      <Topo seed={env.name} />
      <Watermark name={env.name} />

      <div className="grid gap-8 p-6 sm:p-8 md:grid-cols-[minmax(0,1fr)_minmax(0,320px)] md:gap-10">
        <div className="min-w-0">
          <StatusLabel status={status} label={label} />
          <h1 className="mt-2 truncate text-3xl font-semibold tracking-tight sm:text-4xl" title={env.name}>
            {env.name}
          </h1>
          <p className="mt-1 text-sm text-base-content/55">
            {env.groupName}
            {env.namespace && (
              <>
                {' · '}
                <span className="font-mono text-[13px]">ns/{env.namespace}</span>
              </>
            )}
          </p>

          <div key={env.claims.map((c) => c.id).join(',') || 'free'} className="swap-in mt-6">
            {services.length > 0 ? (
              <div>
                <p className="text-sm text-base-content/60">
                  {services.length} service sedang dipakai. {freeLanes(env)}.
                </p>
                <ul className="mt-3 divide-y divide-base-content/8 rounded-box border border-base-content/8 bg-base-100/70">
                  {sessions(services).map((x) => (
                    <SessionRow key={x.username} env={env} session={x} me={me} now={now} />
                  ))}
                </ul>
              </div>
            ) : claim ? (
              <div className="space-y-3">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar username={claim.username} ring={STATUS[status].dot} />
                  <div className="min-w-0">
                    <Truncate text={`@${claim.username}`} className="font-medium" />
                    <p className="text-xs text-base-content/55">
                      {claim.source === 'ci' ? 'Di-claim otomatis dari pipeline' : 'Pemegang claim'} ·{' '}
                      {ago(claim.startedAt, now)}
                    </p>
                  </div>
                </div>
                <div className="flex min-w-0 items-center gap-2.5 text-sm">
                  <BranchIcon width={15} height={15} className="shrink-0 text-base-content/40" />
                  <Truncate text={claim.branch || '—'} className="font-mono text-[13px] text-base-content/80" />
                </div>
                {claim.service && (
                  <div className="flex min-w-0 items-center gap-2.5 text-sm">
                    <ServerIcon width={15} height={15} className="shrink-0 text-base-content/40" />
                    <Truncate text={`${claim.service.name} · ${claim.service.project}`} className="text-base-content/80" />
                  </div>
                )}
                {(hasTicket(ticketOf(claim)) || canManage) && (
                  <div className="flex min-w-0 items-center">
                    <TicketField env={env.name} holder={claim.username} ticket={ticketOf(claim)} canEdit={canManage} />
                  </div>
                )}
                {claim.purpose && <Truncate text={claim.purpose} lines={2} as="p" className="max-w-prose text-base-content/75" />}
                {claim.members.length > 0 && (
                  <div className="flex items-center gap-2 pt-1">
                    <div className="flex -space-x-1.5">
                      {claim.members.slice(0, 5).map((m) => (
                        <span key={m} title={`@${m}`} className="rounded-full ring-2 ring-base-100">
                          <Avatar username={m} size="sm" />
                        </span>
                      ))}
                    </div>
                    <span className="text-xs text-base-content/55">
                      {claim.members.length} anggota tim boleh deploy
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <span
                  className={`grid size-11 place-items-center rounded-full ${env.active ? 'bg-success/12 text-success' : 'bg-base-200'}`}
                  aria-hidden
                >
                  {env.active ? <UnlockIcon /> : <LockIcon />}
                </span>
                <div>
                  <p className="font-medium">{env.active ? 'Kosong, siap dipakai' : 'Dinonaktifkan admin'}</p>
                  <p className="text-sm text-base-content/55">
                    {env.active
                      ? 'Claim seluruh env atau satu service, atau deploy langsung (service-nya otomatis di-claim).'
                      : 'Tidak bisa di-claim.'}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex min-w-0 flex-col justify-between gap-6">
          {claim && (
            <div>
              <p className="text-[13px] text-base-content/55">{indefinite ? 'Durasi' : 'Sisa waktu'}</p>
              {indefinite ? (
                <p className="mt-1 flex items-center gap-2 text-3xl font-semibold tracking-tight">
                  <InfinityIcon width={28} height={28} /> Tanpa batas
                </p>
              ) : (
                <p className={`tabular mt-1 text-3xl font-semibold tracking-tight ${status === 'expiring' ? 'text-warning' : ''}`}>
                  {formatDuration(left)}
                </p>
              )}
              <p className="mt-1 text-sm text-base-content/55">
                {indefinite ? `Sejak ${ago(claim.startedAt, now)}, dilepas manual` : `Dilepas otomatis pukul ${clock(claim.expiresAt!)}`}
              </p>
              {!indefinite && (
                <div className="time-bar mt-3 h-1.5" role="presentation">
                  <span style={{ width: `${pct}%` }} />
                </div>
              )}
            </div>
          )}
          {services.length > 0 && (
            <div>
              <p className="text-[13px] text-base-content/55">Service dipakai</p>
              <p className="tabular mt-1 text-3xl font-semibold tracking-tight">{services.length}</p>
              <p className="mt-1 text-sm text-base-content/55">
                {sessions(services).length > 1 && `oleh ${sessions(services).length} orang · `}
                {services.filter((c) => canDeploy(c, me.user)).length > 0
                  ? `${services.filter((c) => canDeploy(c, me.user)).length} di antaranya milikmu atau timmu`
                  : 'Belum ada yang milikmu'}
              </p>
            </div>
          )}
          <HeroActions env={env} canManage={canManage} mine={mine} onClaim={onClaim} me={me.user} />
        </div>
      </div>
    </section>
  )
}

/**
 * Everything one person holds in the env, as one row: their services, branch, the shared end time,
 * and session-wide actions (+1 jam, lepas semua) for the holder or an admin. A single service can
 * still be let go from its chip.
 */
function SessionRow({ env, session: x, me, now }: { env: Environment; session: Session; me: Me; now: number }) {
  const extend = useSessionExtend()
  const release = useSessionRelease()
  const one = useRelease()
  const toast = useToast()
  const mine = x.username.toLowerCase() === me.user.username.toLowerCase()
  const manage = mine || me.user.isAdmin
  const scope = scopeName(env.name, x.names)
  const error = extend.error ?? release.error ?? one.error
  const several = x.claims.length > 1
  const [handing, setHanding] = useState(false)
  return (
    <li className="px-3.5 py-3">
      <div className="flex min-w-0 items-start gap-3">
        <Avatar username={x.username} ring={sessionCanDeploy(x, me.user) ? 'bg-primary' : 'bg-info'} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-baseline gap-2">
            <Truncate text={`@${x.username}`} className="max-w-[70%] shrink-0 font-medium" />
            <span className="min-w-0 truncate text-xs text-base-content/50">
              {several ? `${x.claims.length} service` : '1 service'}
              {x.source === 'ci' ? ' · via CI' : ''}
            </span>
          </div>
          <ul className="mt-1.5 flex flex-wrap gap-1.5" aria-label={`Service milik @${x.username}`}>
            {x.claims.map((c) => (
              <li
                key={c.id}
                className="flex max-w-full items-center gap-1 rounded-full border border-base-content/10 bg-base-100 py-0.5 pr-1 pl-2.5 text-[13px]"
              >
                <Truncate text={claimName(c)} className="font-medium" />
                <KindBadge kind={laneOf(c)} />
                {manage && several ? (
                  <button
                    className="grid size-5 shrink-0 place-items-center rounded-full text-base-content/40 hover:bg-error/10 hover:text-error"
                    title={`Lepas ${claimName(c)} saja`}
                    aria-label={`Lepas ${claimName(c)} saja`}
                    disabled={one.isPending}
                    onClick={() => {
                      const what = `${env.name} (${claimName(c)})`
                      if (confirm(mine ? `Lepas ${what} saja?` : `Lepas paksa ${what} milik @${x.username}?`))
                        one.mutate({ id: c.id }, { onSuccess: () => toast(`${what} dilepas`) })
                    }}
                  >
                    <XIcon width={11} height={11} />
                  </button>
                ) : (
                  <span className="w-1" />
                )}
              </li>
            ))}
          </ul>
          <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-xs text-base-content/55">
            <BranchIcon width={12} height={12} className="shrink-0" />
            <Truncate text={x.branches.join(', ') || '—'} className="font-mono" />
            {x.members.length > 0 && <span className="shrink-0">· +{x.members.length} tim</span>}
          </div>
          {(hasTicket(x.ticket) || manage) && (
            <div className="mt-1.5 flex min-w-0">
              <TicketField env={env.name} holder={x.username} ticket={x.ticket} canEdit={manage} />
            </div>
          )}
        </div>
        <span
          className={`tabular shrink-0 text-sm ${sessionExpiring(x, now) ? 'font-medium text-warning' : 'text-base-content/65'}`}
          title={x.expiresAt ? `Dilepas otomatis pukul ${clock(x.expiresAt)}` : 'Tanpa batas waktu'}
        >
          {x.expiresAt ? formatDuration(remaining(x.expiresAt, now)) : '∞ tanpa batas'}
        </span>
      </div>
      {manage && (
        <div className="mt-2.5 flex flex-wrap gap-2 pl-[3.25rem]">
          {x.timed && (
            <button
              className="btn btn-sm h-8 border-base-300 bg-base-100 font-medium hover:border-base-content/30 hover:bg-base-200"
              disabled={extend.isPending}
              onClick={() =>
                extend.mutate(
                  { name: env.name, holder: x.username, durationMinutes: 60 },
                  { onSuccess: (r) => toast(`${scope} diperpanjang sampai ${clock(r[0].expiresAt!)}`) },
                )
              }
            >
              <PlusIcon width={14} height={14} /> 1 jam{several ? ' semua' : ''}
            </button>
          )}
          <button
            className="btn btn-sm h-8 border-error/25 bg-base-100 text-error hover:border-error/50"
            disabled={release.isPending}
            onClick={() => {
              if (confirm(mine ? `Lepas ${scope}?` : `Lepas paksa ${scope} milik @${x.username}? Tindakan ini tercatat di audit log.`))
                release.mutate({ name: env.name, holder: x.username }, { onSuccess: () => toast(`${scope} dilepas`) })
            }}
          >
            {mine ? 'Lepas' : 'Lepas paksa'}
            {several ? ' semua' : ''}
          </button>
          <button
            className="btn btn-sm h-8 border-base-300 bg-base-100 font-medium hover:border-base-content/30 hover:bg-base-200"
            onClick={() => setHanding(true)}
            title="Serahkan ke orang lain tanpa jeda"
          >
            <HandoffIcon width={14} height={14} /> Serahkan
          </button>
          <TransferDialog env={env} session={x} open={handing} onClose={() => setHanding(false)} />
        </div>
      )}
      {error && <p className="mt-2 pl-[3.25rem] text-sm text-error">{error.message}</p>}
    </li>
  )
}

function HeroActions({ env, canManage, mine, onClaim, me }: { env: Environment; canManage: boolean; mine: boolean; onClaim: () => void; me: Me['user'] }) {
  const extend = useExtend()
  const release = useRelease()
  const toast = useToast()
  const claim = wholeClaim(env)
  const partial = !claim && env.claims.length > 0
  const error = extend.error ?? release.error
  const scopeName = claim?.service ? `${env.name} (${claim.service.name})` : env.name
  const [handing, setHanding] = useState(false)

  return (
    <div className="space-y-2">
      {!claim && env.active && (
        <button className="btn btn-primary h-12 w-full text-base" onClick={onClaim}>
          <LockIcon width={18} height={18} className="btn-nudge" />
          {partial ? 'Claim Backend/Frontend' : `Claim ${env.name.length <= 16 ? env.name : 'env ini'}`}
        </button>
      )}
      {claim && canManage && (
        <div className="flex gap-2">
          {claim.expiresAt !== null && (
            <button
              className="btn h-12 flex-1 border-base-300 bg-base-100 font-medium hover:border-base-content/30 hover:bg-base-200"
              disabled={extend.isPending}
              onClick={() =>
                extend.mutate(
                  { id: claim.id, durationMinutes: 60 },
                  { onSuccess: (c) => toast(`${scopeName} diperpanjang sampai ${clock(c.expiresAt!)}`) },
                )
              }
            >
              {extend.isPending ? <span className="loading loading-spinner loading-xs" /> : <PlusIcon width={16} height={16} className="btn-nudge" />}
              1 jam
            </button>
          )}
          <button
            className="btn h-12 flex-1 border-error/25 bg-base-100 text-error hover:border-error/50 hover:bg-[color-mix(in_oklch,var(--color-error)_8%,var(--color-base-100))]"
            disabled={release.isPending}
            onClick={() => {
              const msg = mine
                ? `Lepas ${scopeName}?`
                : `Lepas paksa ${scopeName} milik @${claim.username}? Tindakan ini tercatat di audit log.`
              if (confirm(msg)) release.mutate({ id: claim.id }, { onSuccess: () => toast(`${scopeName} dilepas, sekarang kosong`) })
            }}
          >
            {release.isPending && <span className="loading loading-spinner loading-xs" />}
            {mine ? 'Lepas' : 'Lepas paksa'}
          </button>
        </div>
      )}
      {claim && canManage && (
        <>
          <button
            className="btn h-11 w-full border-base-300 bg-base-100 font-medium hover:border-base-content/30 hover:bg-base-200"
            onClick={() => setHanding(true)}
          >
            <HandoffIcon width={16} height={16} className="btn-nudge" />
            Serahkan ke orang lain
          </button>
          <TransferDialog env={env} session={sessions([claim])[0]} open={handing} onClose={() => setHanding(false)} />
        </>
      )}
      {claim && !canManage && !canDeploy(claim, me) && env.active && (
        <QueueButton
          env={env}
          me={me}
          label={env.name}
          className="btn h-12 w-full gap-2 border-base-300 bg-base-100 text-base font-medium hover:border-base-content/30 hover:bg-base-200"
        />
      )}
      {claim && !canManage && !canDeploy(claim, me) && (
        <p className="rounded-field bg-base-content/5 px-3 py-2.5 text-sm text-base-content/65">
          Pipeline akan menolak deploy-mu ke env ini sampai @{claim.username} melepasnya. Antre untuk dikabari di Teams saat kosong.
        </p>
      )}
      {env.url && (
        <a
          href={env.url}
          target="_blank"
          rel="noreferrer"
          className="btn h-11 w-full border-base-300 bg-base-100 font-normal hover:border-base-content/30 hover:bg-base-200"
        >
          <ExternalIcon width={16} height={16} className="btn-nudge" />
          Buka aplikasi
        </a>
      )}
      {error && <p className="text-sm text-error">{error.message}</p>}
    </div>
  )
}

// ---------------------------------------------------------------- versions

/**
 * What runs where: per service, the last successful deploy into this env, and whether someone
 * holds it. FE devs check here that the BE services they depend on run the branch they expect.
 */
function Versions({ env, now }: { env: Environment; now: number }) {
  const services = useServices(env.group)
  const whole = wholeClaim(env)
  const deployed = new Set(env.running.map((r) => r.project))
  const idle = (services.data ?? []).filter((s) => !deployed.has(s.project))
  const dirty = env.running.filter((r) => r.dirty).length
  const holderOf = (project: string) =>
    whole ?? env.claims.find((c) => !c.wholeEnv && c.service?.project === project) ?? null

  if (env.running.length === 0 && idle.length === 0) return null

  return (
    <section
      id="versi"
      aria-labelledby="versi-h"
      className="enter surface scroll-mt-24 overflow-hidden"
      style={{ '--i': 4 } as CSSProperties}
    >
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 px-5 pt-5 pb-3 sm:px-6">
        <div className="min-w-0">
          <h2 id="versi-h" className="flex items-center gap-2 text-base font-semibold">
            <LayersIcon width={17} height={17} /> Versi yang jalan
          </h2>
          <p className="mt-0.5 text-sm text-base-content/55">
            Deploy sukses terakhir per service. Cek di sini sebelum testing yang bergantung pada service lain.
          </p>
        </div>
        {dirty > 0 && (
          <p className="flex items-center gap-1.5 text-sm text-warning">
            <AlertCircleIcon width={15} height={15} />
            {dirty} service masih di branch fitur tanpa pemegang
          </p>
        )}
      </div>

      <div
        role="table"
        aria-labelledby="versi-h"
        className="border-t border-base-content/8 text-sm [--cols:minmax(0,1.1fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.1fr)]"
      >
        <div
          role="row"
          className="hidden grid-cols-[var(--cols)] gap-4 bg-base-content/[0.025] px-6 py-2 text-[13px] text-base-content/55 md:grid"
        >
          <span role="columnheader">Service</span>
          <span role="columnheader">Branch · commit</span>
          <span role="columnheader">Deploy</span>
          <span role="columnheader">Status</span>
        </div>
        <ul className="divide-y divide-base-content/8">
          {env.running.map((r) => (
            <VersionRow key={r.project} run={r} holder={holderOf(r.project)} now={now} />
          ))}
          {idle.map((sv) => (
            <li
              key={sv.id}
              role="row"
              className="grid grid-cols-1 gap-1 px-5 py-3 text-base-content/50 sm:px-6 md:grid-cols-[var(--cols)] md:items-center md:gap-4"
            >
              <span role="cell" className="min-w-0">
                <span className="flex min-w-0 items-center gap-1.5">
                  <Truncate text={sv.name} className="font-medium text-base-content/70" />
                  <KindBadge kind={sv.kind} />
                </span>
                <Truncate text={sv.project} className="font-mono text-xs" />
              </span>
              <span role="cell" className="md:col-span-2">
                Belum pernah di-deploy ke {env.name}
              </span>
              <span role="cell">{holderOf(sv.project) ? <Holder claim={holderOf(sv.project)!} /> : '—'}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function Holder({ claim }: { claim: Claim }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Avatar username={claim.username} size="xs" />
      <Truncate text={`@${claim.username}${claim.wholeEnv ? ' · seluruh env' : ''}`} className="text-base-content/80" />
    </span>
  )
}

function VersionRow({ run: r, holder, now }: { run: Running; holder: Claim | null; now: number }) {
  const d = r.deploy
  const sha = d.sha.slice(0, 8)
  return (
    <li
      role="row"
      className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 px-5 py-3 sm:px-6 md:grid-cols-[var(--cols)] md:items-center md:gap-4 ${
        r.dirty ? 'bg-warning/[0.06]' : ''
      }`}
    >
      <span role="cell" className="min-w-0">
        <span className="flex min-w-0 items-center gap-1.5">
          <Truncate text={r.name} className="font-medium" />
          <KindBadge kind={r.kind} />
        </span>
        <Truncate text={r.project} className="font-mono text-xs text-base-content/50" />
      </span>
      <span role="cell" className="col-start-1 flex min-w-0 items-center gap-1.5 md:col-start-auto">
        <BranchIcon width={13} height={13} className={`shrink-0 ${r.featureBranch ? 'text-info' : 'text-base-content/40'}`} />
        <Truncate text={d.ref || '—'} className="font-mono text-[13px]" />
        {sha &&
          (d.pipelineUrl ? (
            <a
              href={d.pipelineUrl}
              target="_blank"
              rel="noreferrer"
              className="shrink-0 font-mono text-xs text-base-content/45 hover:text-primary hover:underline"
              title="Buka pipeline"
            >
              {sha}
            </a>
          ) : (
            <span className="shrink-0 font-mono text-xs text-base-content/45">{sha}</span>
          ))}
      </span>
      <span role="cell" className="col-start-1 min-w-0 text-xs text-base-content/55 md:col-start-auto md:text-sm">
        <Truncate text={`@${d.username} · ${ago(d.deployedAt, now)}${d.forced ? ' · force' : ''}`} />
      </span>
      <span role="cell" className="col-start-2 row-span-3 row-start-1 min-w-0 self-center md:col-start-auto md:row-span-1 md:row-start-auto">
        {holder ? (
          <Holder claim={holder} />
        ) : r.dirty ? (
          <span
            className="flex items-center gap-1.5 text-warning"
            title="Claim-nya sudah selesai, tapi service ini belum di-deploy ulang dari branch utama."
          >
            <AlertCircleIcon width={14} height={14} className="shrink-0" />
            <Truncate text="Belum dikembalikan" />
          </span>
        ) : (
          <span className="flex items-center gap-1.5 text-base-content/55">
            <span className="size-1.5 shrink-0 rounded-full bg-success" aria-hidden />
            Bebas
          </span>
        )}
      </span>
    </li>
  )
}

// ---------------------------------------------------------------- stats

function Stats({ history, now }: { history?: History; now: number }) {
  const deploys = history?.deployments ?? []
  const claims = history?.claims ?? []
  const failed = deploys.filter((d) => d.status === 'failed').length
  const last = deploys[0]
  const capped = deploys.length >= 50 || claims.length >= 50

  const tiles: { label: string; value: ReactNode; hint: string; tone?: string }[] = [
    { label: 'Deploy', value: <Count n={deploys.length} />, hint: capped ? '50 terakhir' : 'tercatat' },
    {
      label: 'Gagal',
      value: <Count n={failed} />,
      hint: deploys.length ? `${Math.round((failed / deploys.length) * 100)}% dari deploy` : 'belum ada deploy',
      tone: failed ? 'text-error' : undefined,
    },
    { label: 'Deploy terakhir', value: last ? ago(last.deployedAt, now) : '—', hint: last ? `oleh @${last.username}` : 'belum ada' },
    { label: 'Di-claim', value: <Count n={claims.length} />, hint: 'kali' },
  ]

  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {tiles.map((t, i) => (
        <div key={t.label} className="enter surface min-w-0 px-4 py-3.5" style={{ '--i': 2 + i * 0.5 } as CSSProperties}>
          <dt className="text-[13px] text-base-content/55">{t.label}</dt>
          <dd className={`tabular mt-0.5 truncate text-xl font-semibold ${t.tone ?? ''}`}>{t.value}</dd>
          <dd className="truncate text-xs text-base-content/50">{t.hint}</dd>
        </div>
      ))}
    </dl>
  )
}

function Count({ n }: { n: number }) {
  return <>{useCountTo(n)}</>
}

// ---------------------------------------------------------------- activity

type Tone = 'success' | 'error' | 'primary' | 'neutral' | 'warning'
const TONE: Record<Tone, string> = {
  success: 'bg-success/12 text-success',
  error: 'bg-error/12 text-error',
  primary: 'bg-primary/12 text-primary',
  neutral: 'bg-base-content/8 text-base-content/55',
  warning: 'bg-warning/15 text-warning',
}

interface Event {
  key: string
  at: string
  kind: 'deploy' | 'claim'
  tone: Tone
  icon: ReactNode
  title: ReactNode
  titleText: string
  meta: ReactNode
  metaText: string
}

function deployEvent(d: Deployment): Event {
  const failed = d.status === 'failed'
  const sha = d.sha.slice(0, 8)
  return {
    key: `d${d.id}`,
    at: d.deployedAt,
    kind: 'deploy',
    tone: failed ? 'error' : 'success',
    icon: failed ? <AlertCircleIcon width={16} height={16} /> : <RocketIcon width={16} height={16} />,
    title: (
      <>
        <b className="font-medium">@{d.username}</b> {failed ? 'gagal deploy' : 'deploy'}{' '}
        <span className="font-mono text-[13px]">{d.ref || sha}</span>
        {d.forced && <span className="ml-1.5 rounded bg-warning/15 px-1.5 py-0.5 text-[11px] font-medium text-warning">force</span>}
      </>
    ),
    titleText: `@${d.username} ${failed ? 'gagal deploy' : 'deploy'} ${d.ref || sha}${d.forced ? ' (force)' : ''}`,
    meta: (
      <>
        {d.project && <span className="font-mono">{d.project}</span>}
        {d.project && sha && ' · '}
        {sha &&
          (d.pipelineUrl ? (
            <a className="font-mono text-primary hover:underline" href={d.pipelineUrl} target="_blank" rel="noreferrer">
              {sha}
            </a>
          ) : (
            <span className="font-mono">{sha}</span>
          ))}
      </>
    ),
    metaText: [d.project, sha].filter(Boolean).join(' · '),
  }
}

function claimEvents(c: Claim): Event[] {
  const planned =
    c.expiresAt === null ? 'tanpa batas' : formatDuration((new Date(c.expiresAt).getTime() - new Date(c.startedAt).getTime()) / 60_000)
  const detail = [c.branch, ticketInfo(ticketOf(c)).label, c.purpose, c.members.length ? `tim: @${c.members.join(', @')}` : ''].filter(Boolean).join(' · ')
  const what = c.wholeEnv ? 'seluruh env' : claimName(c)
  const out: Event[] = [
    c.transferredFrom ? {
      // A handover: one entry on the new claim (the closed one adds none).
      key: `c${c.id}`,
      at: c.startedAt,
      kind: 'claim',
      tone: 'primary',
      icon: <HandoffIcon width={16} height={16} />,
      title: (
        <>
          <b className="font-medium">@{c.transferredFrom}</b> menyerahkan <b className="font-medium">{what}</b> ke{' '}
          <b className="font-medium">@{c.username}</b>
        </>
      ),
      titleText: `@${c.transferredFrom} menyerahkan ${what} ke @${c.username}`,
      meta: <span className="font-mono">{detail || '—'}</span>,
      metaText: detail,
    } : {
      key: `c${c.id}`,
      at: c.startedAt,
      kind: 'claim',
      tone: 'primary',
      icon: <LockIcon width={16} height={16} />,
      title: (
        <>
          <b className="font-medium">@{c.username}</b> claim {c.wholeEnv ? 'seluruh env' : <b className="font-medium">{claimName(c)}</b>}{' '}
          {planned === 'tanpa batas' ? 'tanpa batas waktu' : `selama ${planned}`}
          {c.source === 'ci' && <span className="text-base-content/50"> · via CI</span>}
        </>
      ),
      titleText: `@${c.username} claim ${c.wholeEnv ? 'seluruh env' : claimName(c)} ${planned}${c.source === 'ci' ? ' via CI' : ''}`,
      meta: <span className="font-mono">{detail || '—'}</span>,
      metaText: detail,
    },
  ]
  if (c.releasedAt && c.releaseReason !== 'transferred') {
    const reason = c.releaseReason
    out.push({
      key: `r${c.id}`,
      at: c.releasedAt,
      kind: 'claim',
      tone: reason === 'admin' ? 'error' : reason === 'expired' ? 'warning' : reason === 'merged' ? 'success' : 'neutral',
      icon: reason === 'expired' ? <ClockIcon width={16} height={16} /> : <UnlockIcon width={16} height={16} />,
      title:
        reason === 'expired' ? (
          <>
            Claim <b className="font-medium">@{c.username}</b> habis waktu
          </>
        ) : reason === 'admin' ? (
          <>
            Claim <b className="font-medium">@{c.username}</b> dilepas paksa admin
          </>
        ) : reason === 'merged' ? (
          <>
            Claim <b className="font-medium">@{c.username}</b>
            {c.service ? ` di ${c.service.name}` : ''} dilepas otomatis: MR <span className="font-mono">{c.branch}</span> di-merge
          </>
        ) : (
          <>
            <b className="font-medium">@{c.username}</b> melepas env
          </>
        ),
      titleText:
        reason === 'expired'
          ? `Claim @${c.username} habis waktu`
          : reason === 'admin'
            ? `Claim @${c.username} dilepas admin`
            : reason === 'merged'
              ? `Claim @${c.username} dilepas otomatis: MR ${c.branch} di-merge`
              : `@${c.username} melepas env`,
      meta: `Dipegang ${formatDuration((new Date(c.releasedAt).getTime() - new Date(c.startedAt).getTime()) / 60_000)}`,
      metaText: '',
    })
  }
  return out
}

type Filter = 'all' | 'deploy' | 'claim'

function Activity({ history, loading, now }: { history?: History; loading: boolean; now: number }) {
  const [filter, setFilter] = useState<Filter>('all')

  const groups = useMemo(() => {
    if (!history) return []
    const events = [...history.deployments.map(deployEvent), ...history.claims.flatMap(claimEvents)]
      .filter((e) => filter === 'all' || e.kind === filter)
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    const out: { day: string; events: Event[] }[] = []
    for (const e of events) {
      const day = dayLabel(e.at, now)
      if (out.at(-1)?.day !== day) out.push({ day, events: [] })
      out.at(-1)!.events.push(e)
    }
    return out
  }, [history, filter, now])

  return (
    // On large screens the side panels set the row height: `contain: size` keeps this card's own
    // content out of the row's sizing, the grid stretches it to match, and the list scrolls inside.
    // Stacked on a phone it is capped instead.
    <section
      aria-labelledby="activity-h"
      className="enter surface flex max-h-[34rem] min-w-0 flex-col p-5 sm:p-6 lg:max-h-none lg:min-h-[24rem] lg:[contain:size]"
      style={{ '--i': 4 } as CSSProperties}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <h2 id="activity-h" className="text-lg font-semibold">
          Aktivitas
        </h2>
        <Segmented
          label="Filter aktivitas"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'Semua' },
            { value: 'deploy', label: 'Deploy' },
            { value: 'claim', label: 'Claim' },
          ]}
        />
      </div>

      {loading ? (
        <div className="mt-6 space-y-4">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="skeleton h-12 rounded-field" />
          ))}
        </div>
      ) : groups.length === 0 ? (
        <p className="mt-6 rounded-field border border-dashed border-base-content/15 p-8 text-center text-sm text-base-content/55">
          {filter === 'deploy' ? 'Belum ada deploy tercatat.' : filter === 'claim' ? 'Belum pernah di-claim.' : 'Belum ada aktivitas.'}
        </p>
      ) : (
        <div key={filter} className="swap-in scroll-list -mx-2 mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-2 pb-6">
          {groups.map((g) => (
            <div key={g.day}>
              <h3 className="sticky top-0 z-10 -mx-2 mb-0.5 bg-base-100/90 px-2 py-1.5 text-xs font-medium text-base-content/50 backdrop-blur">
                {g.day}
              </h3>
              <ol>
                {g.events.map((e, i) => (
                  <li key={e.key} className="relative flex gap-3 py-2.5">
                    {i < g.events.length - 1 && (
                      <span className="absolute top-12 bottom-0 left-4 w-px bg-base-content/10" aria-hidden />
                    )}
                    <span className={`relative grid size-8 shrink-0 place-items-center rounded-full ${TONE[e.tone]}`} aria-hidden>
                      {e.icon}
                    </span>
                    <div className="min-w-0 flex-1 pt-0.5">
                      <div className="flex min-w-0 items-baseline gap-3">
                        <p className="min-w-0 flex-1 truncate text-sm" title={e.titleText}>
                          {e.title}
                        </p>
                        <time className="tabular shrink-0 text-xs text-base-content/50" dateTime={e.at} title={new Date(e.at).toLocaleString('id-ID')}>
                          {clock(e.at)}
                        </time>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-base-content/55" title={e.metaText}>
                        {e.meta}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

// ---------------------------------------------------------------- side panels

function useCopy() {
  const toast = useToast()
  return async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast(`${what} disalin`)
    } catch {
      toast(`Tidak bisa menyalin ${what.toLowerCase()}`, 'error')
    }
  }
}

function InfoPanel({ env }: { env: Environment }) {
  const copy = useCopy()
  const rows: { label: string; value?: string; mono?: boolean; href?: string }[] = [
    { label: 'Group', value: env.groupName },
    { label: 'Namespace', value: env.namespace, mono: true },
    { label: 'URL', value: env.url, href: env.url },
  ]
  return (
    <section aria-labelledby="info-h" className="surface p-5">
      <h2 id="info-h" className="text-base font-semibold">
        Info
      </h2>
      <dl className="mt-3 divide-y divide-base-content/8">
        {rows.map((r) => (
          <div key={r.label} className="flex min-w-0 items-center gap-3 py-2.5">
            <dt className="w-24 shrink-0 text-sm text-base-content/55">{r.label}</dt>
            <dd className="flex min-w-0 flex-1 items-center gap-1">
              {r.value ? (
                <>
                  {r.href ? (
                    <a href={r.href} target="_blank" rel="noreferrer" className="min-w-0 flex-1 text-sm text-primary hover:underline">
                      <Truncate text={r.value} />
                    </a>
                  ) : (
                    <Truncate text={r.value} className={`flex-1 text-sm ${r.mono ? 'font-mono text-[13px]' : ''}`} />
                  )}
                  {r.label !== 'Group' && (
                    <button
                      className="btn btn-ghost btn-square btn-sm shrink-0 text-base-content/50 hover:text-base-content"
                      onClick={() => copy(r.value!, r.label)}
                      aria-label={`Salin ${r.label.toLowerCase()}`}
                      title={`Salin ${r.label.toLowerCase()}`}
                    >
                      <CopyIcon width={15} height={15} />
                    </button>
                  )}
                </>
              ) : (
                <span className="text-sm text-base-content/40">—</span>
              )}
            </dd>
          </div>
        ))}
        {env.description && (
          <div className="py-2.5">
            <dt className="text-sm text-base-content/55">Catatan</dt>
            <dd className="mt-1 text-sm">
              <Truncate text={env.description} lines={2} />
            </dd>
          </div>
        )}
      </dl>
    </section>
  )
}

/** Who is waiting for what here; the first in line for each service is told in Teams when it frees up. */
function QueuePanel({ env, me, now }: { env: Environment; me: Me; now: number }) {
  const leave = useLeaveQueue()
  const toast = useToast()
  if (env.queue.length === 0) return null
  return (
    <section aria-labelledby="queue-h" className="surface p-5">
      <h2 id="queue-h" className="flex items-center gap-2 text-base font-semibold">
        <ClockIcon width={17} height={17} /> Antrean
        <span className="font-normal text-base-content/50">{env.queue.length}</span>
      </h2>
      <p className="mt-1 text-sm text-base-content/55">
        Saat kosong, yang pertama dikabari di Teams dan punya giliran 15 menit sebelum yang berikutnya dikabari.
      </p>
      <ul className="mt-3 space-y-2.5">
        {env.queue.map((q) => {
          const own = q.username.toLowerCase() === me.user.username.toLowerCase()
          return (
            <li key={q.id} className="flex min-w-0 items-center gap-2.5">
              <span className="tabular grid size-6 shrink-0 place-items-center rounded-full bg-base-content/8 text-xs font-medium text-base-content/65">
                {q.position}
              </span>
              <Avatar username={q.username} size="sm" />
              <div className="min-w-0 flex-1">
                <Truncate text={`@${q.username}${own ? ' (kamu)' : ''}`} className="text-sm font-medium" />
                <Truncate
                  text={`${q.wholeEnv ? 'seluruh env' : q.fe ? 'Frontend' : q.be ? 'Backend' : q.service?.name} · sejak ${ago(q.createdAt, now)}`}
                  className="text-xs text-base-content/55"
                />
              </div>
              {(own || me.user.isAdmin) && (
                <button
                  className="grid size-7 shrink-0 place-items-center rounded-full text-base-content/40 hover:bg-error/10 hover:text-error"
                  aria-label={own ? 'Keluar dari antrean' : `Hapus @${q.username} dari antrean`}
                  disabled={leave.isPending}
                  onClick={() => leave.mutate({ id: q.id }, { onSuccess: () => toast(own ? 'Keluar dari antrean' : `@${q.username} dihapus dari antrean`, 'info') })}
                >
                  <XIcon width={13} height={13} />
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function MembersPanel({ env, me }: { env: Environment; me: Me }) {
  // One team per person's session: the viewer's own, or every one for an admin.
  const all = sessions(env.claims)
  const editable = all.filter((x) => x.username.toLowerCase() === me.user.username.toLowerCase() || me.user.isAdmin)
  const [pick, setPick] = useState<string | null>(null)
  const session = editable.find((x) => x.username === pick) ?? editable[0] ?? all[0]
  const canEdit = !!session && editable.includes(session)
  const update = useSessionMembers()
  const toast = useToast()
  const members = session?.members ?? []

  function save(next: string[]) {
    const added = next.filter((u) => !members.includes(u))
    const removed = members.filter((u) => !next.includes(u))
    update.mutate(
      { name: env.name, holder: session!.username, members: next },
      { onSuccess: () => toast(added.length ? `@${added.join(', @')} ditambahkan` : `@${removed.join(', @')} dihapus dari tim`) },
    )
  }

  return (
    <section aria-labelledby="members-h" className="surface p-5">
      <h2 id="members-h" className="flex items-center gap-2 text-base font-semibold">
        <UsersIcon width={17} height={17} /> Anggota tim
      </h2>
      <p className="mt-1 text-sm text-base-content/55">
        {session
          ? `Selain @${session.username}, mereka juga boleh deploy ke ${
              session.names.includes('seluruh env') ? 'env ini' : session.names.join(', ')
            }.`
          : 'Anggota bisa ditambahkan saat env di-claim.'}
      </p>

      {editable.length > 1 && (
        <select className="select select-sm mt-3 w-full" value={session?.username} onChange={(e) => setPick(e.target.value)} aria-label="Claim">
          {editable.map((x) => (
            <option key={x.username} value={x.username}>
              @{x.username} · {x.names.join(', ')}
            </option>
          ))}
        </select>
      )}

      {session && (
        <div className="mt-4">
          {canEdit ? (
            <PeoplePicker key={session.username} value={members} onChange={save} exclude={[session.username]} placeholder="Tambah anggota dari GitLab" />
          ) : members.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {members.map((m) => (
                <li key={m} className="flex max-w-full items-center gap-1.5 rounded-full border border-base-content/10 bg-base-100 py-1 pr-2.5 pl-1">
                  <Avatar username={m} size="sm" />
                  <Truncate text={`@${m}`} className="text-sm" />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-base-content/45">Belum ada anggota.</p>
          )}
          {update.isPending && <p className="mt-2 text-xs text-base-content/50">Menyimpan…</p>}
          {update.error && <p className="mt-2 text-sm text-error">{update.error.message}</p>}
        </div>
      )}
    </section>
  )
}
