import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useEnvironment, useExtend, useHistory, useRelease, useUpdateMembers } from '../api/queries'
import type { Claim, Deployment, Environment, History, Me } from '../api/types'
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
} from '../components/icons'
import { Segmented } from '../components/Segmented'
import { canDeploy, envStatus, holds, isExpiring, serviceClaims, STATUS, wholeClaim } from '../components/status'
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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Activity history={history.data} loading={history.isPending} now={now} />
        <aside className="enter space-y-6" style={{ '--i': 5 } as CSSProperties}>
          <InfoPanel env={e} />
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
                  {services.length} service sedang dipakai. Service lain di env ini masih bisa di-claim.
                </p>
                <ul className="mt-3 divide-y divide-base-content/8 rounded-box border border-base-content/8 bg-base-100/70">
                  {services.map((c) => (
                    <ServiceClaimRow key={c.id} claim={c} me={me} now={now} />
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

/** One service claim in the hero: who, which service, branch, time left, and actions for its holder or an admin. */
function ServiceClaimRow({ claim: c, me, now }: { claim: Claim; me: Me; now: number }) {
  const extend = useExtend()
  const release = useRelease()
  const toast = useToast()
  const mine = holds(c, me.user)
  const manage = mine || me.user.isAdmin
  const scope = `${c.env} (${c.service?.name})`
  const error = extend.error ?? release.error
  return (
    <li className="px-3.5 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <Avatar username={c.username} ring={canDeploy(c, me.user) ? 'bg-primary' : 'bg-info'} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-baseline gap-2">
            <Truncate text={c.service?.name ?? '—'} className="font-medium" />
            <Truncate text={`@${c.username}`} className="text-sm text-base-content/60" />
          </div>
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-base-content/55">
            <BranchIcon width={12} height={12} className="shrink-0" />
            <Truncate text={c.branch || '—'} className="font-mono" />
            {c.members.length > 0 && <span className="shrink-0">· +{c.members.length} tim</span>}
          </div>
        </div>
        <span
          className={`tabular shrink-0 text-sm ${isExpiring(c, now) ? 'font-medium text-warning' : 'text-base-content/65'}`}
          title={c.expiresAt ? `Dilepas otomatis pukul ${clock(c.expiresAt)}` : 'Tanpa batas waktu'}
        >
          {c.expiresAt ? formatDuration(remaining(c.expiresAt, now)) : '∞ tanpa batas'}
        </span>
      </div>
      {manage && (
        <div className="mt-2.5 flex gap-2 pl-[3.25rem]">
          {c.expiresAt !== null && (
            <button
              className="btn btn-sm h-8 border-base-300 bg-base-100 font-medium hover:border-base-content/30 hover:bg-base-200"
              disabled={extend.isPending}
              onClick={() =>
                extend.mutate({ id: c.id, durationMinutes: 60 }, { onSuccess: (r) => toast(`${scope} diperpanjang sampai ${clock(r.expiresAt!)}`) })
              }
            >
              <PlusIcon width={14} height={14} /> 1 jam
            </button>
          )}
          <button
            className="btn btn-sm h-8 border-error/25 bg-base-100 text-error hover:border-error/50"
            disabled={release.isPending}
            onClick={() => {
              if (confirm(mine ? `Lepas ${scope}?` : `Lepas paksa ${scope} milik @${c.username}?`))
                release.mutate({ id: c.id }, { onSuccess: () => toast(`${scope} dilepas`) })
            }}
          >
            {mine ? 'Lepas' : 'Lepas paksa'}
          </button>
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

  return (
    <div className="space-y-2">
      {!claim && env.active && (
        <button className="btn btn-primary h-12 w-full text-base" onClick={onClaim}>
          <LockIcon width={18} height={18} className="btn-nudge" />
          {partial ? 'Claim service lain' : `Claim ${env.name.length <= 16 ? env.name : 'env ini'}`}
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
      {claim && !canManage && !canDeploy(claim, me) && (
        <p className="rounded-field bg-base-content/5 px-3 py-2.5 text-sm text-base-content/65">
          Pipeline akan menolak deploy-mu ke env ini sampai @{claim.username} melepasnya.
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
  const detail = [c.branch, c.purpose, c.members.length ? `tim: @${c.members.join(', @')}` : ''].filter(Boolean).join(' · ')
  const out: Event[] = [
    {
      key: `c${c.id}`,
      at: c.startedAt,
      kind: 'claim',
      tone: 'primary',
      icon: <LockIcon width={16} height={16} />,
      title: (
        <>
          <b className="font-medium">@{c.username}</b> claim {c.wholeEnv ? 'seluruh env' : <b className="font-medium">{c.service?.name}</b>}{' '}
          {planned === 'tanpa batas' ? 'tanpa batas waktu' : `selama ${planned}`}
          {c.source === 'ci' && <span className="text-base-content/50"> · via CI</span>}
        </>
      ),
      titleText: `@${c.username} claim ${c.wholeEnv ? 'seluruh env' : c.service?.name} ${planned}${c.source === 'ci' ? ' via CI' : ''}`,
      meta: <span className="font-mono">{detail || '—'}</span>,
      metaText: detail,
    },
  ]
  if (c.releasedAt) {
    const reason = c.releaseReason
    out.push({
      key: `r${c.id}`,
      at: c.releasedAt,
      kind: 'claim',
      tone: reason === 'admin' ? 'error' : reason === 'expired' ? 'warning' : 'neutral',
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
        ) : (
          <>
            <b className="font-medium">@{c.username}</b> melepas env
          </>
        ),
      titleText:
        reason === 'expired' ? `Claim @${c.username} habis waktu` : reason === 'admin' ? `Claim @${c.username} dilepas admin` : `@${c.username} melepas env`,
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

function MembersPanel({ env, me }: { env: Environment; me: Me }) {
  // The claims whose team the viewer can edit: their own, or every claim for an admin.
  const editable = env.claims.filter((c) => holds(c, me.user) || me.user.isAdmin)
  const [pick, setPick] = useState<number | null>(null)
  const claim = editable.find((c) => c.id === pick) ?? editable[0] ?? wholeClaim(env) ?? env.claims[0]
  const canEdit = !!claim && editable.some((c) => c.id === claim.id)
  const update = useUpdateMembers()
  const toast = useToast()
  const members = claim?.members ?? []

  function save(next: string[]) {
    const added = next.filter((u) => !members.includes(u))
    const removed = members.filter((u) => !next.includes(u))
    update.mutate(
      { id: claim!.id, members: next },
      { onSuccess: () => toast(added.length ? `@${added.join(', @')} ditambahkan` : `@${removed.join(', @')} dihapus dari tim`) },
    )
  }

  return (
    <section aria-labelledby="members-h" className="surface p-5">
      <h2 id="members-h" className="flex items-center gap-2 text-base font-semibold">
        <UsersIcon width={17} height={17} /> Anggota tim
      </h2>
      <p className="mt-1 text-sm text-base-content/55">
        {claim
          ? `Selain @${claim.username}, mereka juga boleh deploy ke ${claim.wholeEnv ? 'env ini' : claim.service?.name}.`
          : 'Anggota bisa ditambahkan saat env di-claim.'}
      </p>

      {editable.length > 1 && (
        <select className="select select-sm mt-3 w-full" value={claim?.id} onChange={(e) => setPick(Number(e.target.value))} aria-label="Claim">
          {editable.map((c) => (
            <option key={c.id} value={c.id}>
              {c.wholeEnv ? 'Seluruh env' : c.service?.name} · @{c.username}
            </option>
          ))}
        </select>
      )}

      {claim && (
        <div className="mt-4">
          {canEdit ? (
            <PeoplePicker key={claim.id} value={members} onChange={save} exclude={[claim.username]} placeholder="Tambah anggota dari GitLab" />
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
