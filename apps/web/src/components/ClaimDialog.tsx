import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useClaim, useEnvironment, useServices } from '../api/queries'
import type { AppService, Environment, Policy, ServiceKind, User } from '../api/types'
import { clock, formatDuration } from '../lib/time'
import { Avatar } from './Avatar'
import { AlertIcon, BranchIcon, ClockIcon, InfinityIcon, LinkIcon, LockIcon, ServerIcon, TicketIcon, UsersIcon } from './icons'
import { BranchCombobox, PeoplePicker } from './Pickers'
import { KIND_LABEL } from './KindBadge'
import { QueueButton } from './QueueButton'
import { Segmented } from './Segmented'
import { beClaim, canDeploy, claimName, feClaim, scopeName, serviceClaims, sessions, wholeClaim } from './status'
import { NO_TICKET, TicketInputs, hasTicket, ticketError, ticketInfo, type Ticket } from './Ticket'
import { useToast } from './Toast'
import { Truncate } from './Truncate'

const PRESETS = [60, 120, 240, 480]
/** Sentinel for the "no time limit" choice. */
const INDEFINITE = -1

interface Props {
  env: Environment | null
  me: User
  policy: Policy
  onClose: () => void
}

type Scope = 'be' | 'fe' | 'env'

function Field({ icon, label, children, hint }: { icon?: ReactNode; label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <fieldset className="fieldset gap-1.5">
      <legend className="fieldset-legend">
        {icon} {label}
      </legend>
      {children}
      {hint && <p className="text-xs text-base-content/60">{hint}</p>}
    </fieldset>
  )
}

export function ClaimDialog({ env: opened, me, policy, onClose }: Props) {
  // The dialog opens with the card's snapshot; follow the live env so taken services and the
  // queue update while it is open (e.g. after joining a queue).
  const live = useEnvironment(opened?.name ?? '', !!opened)
  const env = opened && live.data?.name === opened.name ? live.data : opened
  const ref = useRef<HTMLDialogElement>(null)
  const claim = useClaim()
  const toast = useToast()
  const services = useServices(env?.group)
  const [scope, setScope] = useState<Scope>('be')
  const [picked, setPicked] = useState<number[]>([])
  const [envServiceId, setEnvServiceId] = useState(0)
  const [feServiceId, setFeServiceId] = useState(0)
  const [minutes, setMinutes] = useState(policy.defaultClaimMinutes)
  const [branch, setBranch] = useState('')
  const [purpose, setPurpose] = useState('')
  const [ticket, setTicket] = useState<Ticket>(NO_TICKET)
  const [members, setMembers] = useState<string[]>([])

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (env) {
      setScope('be')
      setPicked([])
      setEnvServiceId(0)
      setFeServiceId(0)
      setMinutes(policy.defaultClaimMinutes)
      setBranch('')
      setPurpose('')
      setTicket(NO_TICKET)
      setMembers([])
      claim.reset()
      d.showModal()
    } else if (d.open) {
      d.close()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened?.name])

  const busy = env ? serviceClaims(env) : []
  const taken = new Map(busy.map((c) => [c.service?.id, c]))
  const blockedWhole = env ? !!wholeClaim(env) || busy.length > 0 : false
  const list = services.data ?? []
  // A whole-env claim cannot sit next to service claims: fall back to Backend.
  const effectiveScope: Scope = scope === 'env' && blockedWhole ? 'be' : scope
  // Backend: several services, one claim each. Frontend: one per env, whichever FE project.
  const beList = list.filter((s) => s.kind !== 'fe')
  const feList = list.filter((s) => s.kind === 'fe')
  const chosen = beList.filter((s) => picked.includes(s.id))
  const groups = (['be', 'other'] as ServiceKind[])
    .map((k) => ({ kind: k, items: beList.filter((s) => (s.kind ?? 'other') === k) }))
    .filter((g) => g.items.length > 0)
  const fe = env ? feClaim(env) : undefined
  // Backend has one holder per env (shared database: migrations must not meet).
  const be = env ? beClaim(env, me) : undefined
  const beHeld = be ? busy.filter((c) => c.username === be.username && !c.wholeEnv && c.lane !== 'fe' && c.service?.kind !== 'fe') : []
  const feService = feList.length === 1 ? feList[0] : feList.find((s) => s.id === feServiceId)
  const feReady = !fe && (feList.length <= 1 || !!feService)
  // My other service claims here: new ones join them (shared members and end time).
  const mySession = sessions(busy).find((x) => x.username.toLowerCase() === me.username.toLowerCase())
  const joining = effectiveScope !== 'env' && !!mySession
  // Already holding this env's Backend: a claim without services would add nothing.
  const myBE = !!mySession?.claims.some((c) => c.lane === 'be' || (!c.wholeEnv && !c.lane && c.service?.kind !== 'fe'))
  // A Backend claim without services covers all of them.
  const beAll = beHeld.some((c) => !c.service)
  const beNames = beHeld.map(claimName).join(', ')
  const branchProject =
    effectiveScope === 'env'
      ? list.find((s) => s.id === envServiceId)?.project
      : effectiveScope === 'fe'
        ? feService?.project
        : chosen[0]?.project

  const presets = Array.from(new Set([...PRESETS, policy.defaultClaimMinutes]))
    .filter((m) => m <= policy.maxClaimMinutes)
    .sort((a, b) => a - b)
  const options = policy.allowIndefinite ? [...presets, INDEFINITE] : presets
  const indefinite = minutes === INDEFINITE
  let untilMs = Date.now() + minutes * 60_000
  if (joining && mySession?.expiresAt) untilMs = Math.max(untilMs, new Date(mySession.expiresAt).getTime())
  const until = new Date(untilMs).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
  const ticketErr = ticketError(ticket)
  const ready =
    (effectiveScope === 'env' || (effectiveScope === 'fe' ? feReady : !be && (chosen.length > 0 || !myBE))) && !ticketErr
  // Joining my session keeps its ticket unless I type a new one.
  const sessionTicket = joining && mySession && hasTicket(mySession.ticket) ? mySession.ticket : null

  function toggle(id: number) {
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
    setBranch('')
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!env || !ready) return
    claim.mutate(
      {
        name: env.name,
        ...(effectiveScope === 'env'
          ? { wholeEnv: true, serviceId: envServiceId || undefined }
          : effectiveScope === 'fe'
            ? { wholeEnv: false, lane: 'fe' as const, serviceIds: feService ? [feService.id] : [] }
            : { wholeEnv: false, lane: 'be' as const, serviceIds: picked }),
        ...(indefinite ? { indefinite: true } : { durationMinutes: minutes }),
        branch,
        purpose,
        ticket: ticket.code.trim(),
        ticketUrl: ticket.url.trim(),
        members,
      },
      {
        onSuccess: (cs) => {
          const target = scopeName(env.name, effectiveScope === 'env' ? [] : cs.map(claimName))
          const exp = cs[0]?.expiresAt
          toast(exp ? `${target} di-claim sampai ${clock(exp)}` : `${target} di-claim tanpa batas waktu`)
          onClose()
        },
      },
    )
  }

  return (
    <dialog ref={ref} className="modal modal-bottom sm:modal-middle" onClose={onClose}>
      <form onSubmit={submit} className="surface modal-box max-h-[92vh] space-y-4 overflow-y-auto sm:max-w-lg">
        <div className="min-w-0">
          <h3 className="truncate text-lg font-semibold" title={env?.name ?? ''}>
            Claim {env?.name}
          </h3>
          <p className="text-sm text-base-content/60">
            {effectiveScope === 'env'
              ? 'Seluruh env terkunci: orang lain tidak bisa deploy apa pun ke sini.'
              : effectiveScope === 'fe'
                ? 'Frontend env ini jadi milikmu: FE hanya satu per env, jadi orang lain tidak bisa claim FE. Backend tetap bisa dipakai.'
                : 'Backend env ini jadi milikmu: satu pemegang BE per env supaya migrasi database tidak bentrok. Centang service yang akan kamu deploy, atau biarkan kosong untuk memegang semua service BE; Frontend tetap bisa dipakai orang lain.'}
          </p>
        </div>

        {busy.length > 0 && (
          <div className="rounded-field bg-info/10 px-3 py-2.5 text-sm">
            <p className="font-medium text-info">Service yang sedang dipakai di {env?.name}</p>
            <ul className="mt-1.5 space-y-1">
              {sessions(busy).map((x) => (
                <li key={x.username} className="flex min-w-0 items-center gap-2">
                  <Avatar username={x.username} size="xs" />
                  <Truncate text={`${x.names.join(', ')} · @${x.username}`} className="text-base-content/75" />
                </li>
              ))}
            </ul>
          </div>
        )}

        <Field icon={<LockIcon width={14} height={14} />} label="Yang di-claim">
          <Segmented
            label="Yang di-claim"
            fill
            value={effectiveScope}
            onChange={(v) => setScope(v)}
            options={[
              { value: 'be', label: 'Backend', title: be ? `Backend dipakai @${be.username}` : undefined },
              { value: 'fe', label: 'Frontend', title: fe ? `Frontend dipakai @${fe.username}` : undefined },
              { value: 'env', label: 'Seluruh env', title: blockedWhole ? 'Ada service yang sedang dipakai' : undefined },
            ]}
          />
          {blockedWhole && scope === 'env' && (
            <p className="text-xs text-warning">Seluruh env tidak bisa dikunci selama ada service yang dipakai.</p>
          )}
        </Field>

        {effectiveScope === 'be' && (
          <Field
            icon={<ServerIcon width={14} height={14} />}
            label={
              <>
                Service BE <span className="font-normal text-base-content/50">· satu pemegang per env</span>
              </>
            }
            hint={
              be
                ? undefined
                : myBE && chosen.length === 0
                  ? 'Backend env ini sudah kamu pegang; centang service untuk mencatat yang akan kamu deploy.'
                  : beList.length > 0
                    ? 'Opsional. Tanpa centang, semua service BE env ini (termasuk yang belum terdaftar) kamu pegang dan deploy-nya tercatat otomatis.'
                    : undefined
            }
          >
            {be && env ? (
              <div role="note" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-field border border-warning/30 bg-warning/8 px-3 py-2.5 text-sm">
                <Avatar username={be.username} size="sm" />
                <p className="min-w-0 flex-1 basis-48 text-base-content/80">
                  {canDeploy(be, me) ? (
                    <>
                      Backend {env.name} dipegang <span className="font-medium">@{be.username}</span> dan kamu anggota timnya: langsung
                      deploy {beAll ? 'service BE apa pun' : beNames}.
                      {beAll ? '' : ` Butuh service lain? Minta @${be.username} menambahkannya.`}
                    </>
                  ) : (
                    <>
                      Backend {env.name} sedang dipakai <span className="font-medium">@{be.username}</span>
                      {beAll ? ' (semua service)' : ` (${beNames})`}
                      {be.expiresAt ? ` sampai ${clock(be.expiresAt)}` : ' tanpa batas waktu'}. BE hanya satu pemegang per env supaya
                      migrasi database tidak bentrok.
                    </>
                  )}
                </p>
                {!canDeploy(be, me) && (
                  <QueueButton
                    env={env}
                    me={me}
                    lane="be"
                    label={`${env.name} (Backend)`}
                    className="btn btn-sm h-8 shrink-0 gap-1.5 border-base-300 bg-base-100 font-medium"
                  />
                )}
              </div>
            ) : beList.length === 0 ? (
              <p className="rounded-field bg-base-200/60 px-3 py-2.5 text-sm text-base-content/65">
                Belum ada service BE terdaftar di group ini. Claim tetap mengunci semua service backend env ini; deploy dari pipeline
                mendaftarkan service-nya otomatis, atau admin bisa import daftar service (JSON) di halaman Admin.
              </p>
            ) : (
              <div className="space-y-3">
                {groups.map((g) => (
                  <div key={g.kind}>
                    {groups.length > 1 && (
                      <p className="mb-1.5 text-xs font-medium text-base-content/50">{KIND_LABEL[g.kind]}</p>
                    )}
                    <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2" aria-label={`Pilih service ${KIND_LABEL[g.kind]}`}>
                      {g.items.map((s) => (
                        <ServiceTile
                          key={s.id}
                          service={s}
                          holder={taken.get(s.id)?.username}
                          on={picked.includes(s.id)}
                          onToggle={() => toggle(s.id)}
                          queue={null}
                        />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </Field>
        )}

        {effectiveScope === 'fe' && (
          <Field
            icon={<ServerIcon width={14} height={14} />}
            label={
              <>
                Frontend <span className="font-normal text-base-content/50">· satu per env</span>
              </>
            }
          >
            {fe && env ? (
              <div role="note" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-field border border-warning/30 bg-warning/8 px-3 py-2.5 text-sm">
                <Avatar username={fe.username} size="sm" />
                <p className="min-w-0 flex-1 basis-48 text-base-content/80">
                  {canDeploy(fe, me) ? (
                    <>
                      Frontend {env.name} dipegang <span className="font-medium">@{fe.username}</span>
                      {fe.username.toLowerCase() === me.username.toLowerCase() ? ' (kamu)' : ', dan kamu anggota timnya'}: langsung deploy saja.
                    </>
                  ) : (
                    <>
                      Frontend {env.name} sedang dipakai <span className="font-medium">@{fe.username}</span>
                      {fe.service ? ` (${fe.service.name})` : ''}
                      {fe.expiresAt ? ` sampai ${clock(fe.expiresAt)}` : ' tanpa batas waktu'}. FE hanya satu per env.
                    </>
                  )}
                </p>
                {!canDeploy(fe, me) && (
                  <QueueButton
                    env={env}
                    me={me}
                    lane="fe"
                    label={`${env.name} (Frontend)`}
                    className="btn btn-sm h-8 shrink-0 gap-1.5 border-base-300 bg-base-100 font-medium"
                  />
                )}
              </div>
            ) : feList.length > 1 ? (
              <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2" aria-label="Pilih project frontend">
                {feList.map((s) => (
                  <ServiceTile
                    key={s.id}
                    service={s}
                    radio
                    on={feServiceId === s.id}
                    onToggle={() => {
                      setFeServiceId(s.id)
                      setBranch('')
                    }}
                    queue={null}
                  />
                ))}
              </ul>
            ) : (
              <p className="rounded-field bg-base-200/60 px-3 py-2.5 text-sm text-base-content/65">
                {feList.length === 1 ? (
                  <>
                    Project: <span className="font-mono text-[13px] text-base-content/80">{feList[0].project}</span>
                  </>
                ) : (
                  'Belum ada project FE terdaftar; claim tetap mengunci frontend env ini.'
                )}
              </p>
            )}
          </Field>
        )}

        {effectiveScope === 'env' && list.length > 0 && (
          <Field
            icon={<ServerIcon width={14} height={14} />}
            label="Service (opsional)"
            hint="Hanya sebagai keterangan dan untuk mencari branch; seluruh env tetap terkunci."
          >
            <select
              className="select w-full"
              value={envServiceId}
              onChange={(e) => {
                setEnvServiceId(Number(e.target.value))
                setBranch('')
              }}
            >
              <option value={0}>— Tanpa service —</option>
              {list.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} — {s.project}
                </option>
              ))}
            </select>
          </Field>
        )}

        {joining && mySession && (
          <div role="note" className="flex items-start gap-2.5 rounded-field bg-primary/8 px-3 py-2.5 text-sm">
            <LinkIcon width={16} height={16} className="mt-0.5 shrink-0 text-primary" />
            <p className="text-base-content/75">
              Digabung dengan claim-mu di env ini (<span className="font-medium text-base-content">{mySession.names.join(', ')}</span>):
              anggota tim disatukan dan semuanya berakhir bersamaan
              {mySession.expiresAt && !indefinite ? (
                <>
                  , pukul <span className="font-semibold text-base-content">{until}</span>
                </>
              ) : null}
              .
            </p>
          </div>
        )}

        <Field icon={<ClockIcon width={14} height={14} />} label="Durasi">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {options.map((m) => (
              <button
                type="button"
                key={m}
                aria-pressed={m === minutes}
                className={`btn ${m === INDEFINITE ? 'col-span-full' : ''} ${
                  m === minutes ? 'btn-neutral' : 'btn-outline border-base-300 font-normal hover:border-base-content/30 hover:bg-base-200 hover:text-base-content'
                }`}
                onClick={() => setMinutes(m)}
              >
                {m === INDEFINITE ? (
                  <>
                    <InfinityIcon width={18} height={18} /> Tanpa batas waktu
                  </>
                ) : (
                  formatDuration(m)
                )}
              </button>
            ))}
          </div>
          {indefinite ? (
            <div role="note" className="alert alert-warning alert-soft mt-1 items-start text-sm">
              <AlertIcon className="mt-0.5 shrink-0" />
              <div>
                <p className="font-medium">Tidak akan dilepas otomatis.</p>
                <p>
                  Lepas sendiri kalau sudah selesai; pengingat dikirim ke Teams setiap {policy.indefiniteReminderHours} jam.
                  Keperluan wajib diisi.
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-base-content/60">
              Sampai pukul <span className="font-semibold text-base-content">{until}</span>, lalu dilepas otomatis.
            </p>
          )}
        </Field>

        <Field
          icon={<BranchIcon width={14} height={14} />}
          label="Branch"
          hint={
            !branchProject
              ? 'Pilih service di atas untuk mencari branch dari GitLab.'
              : chosen.length > 1
                ? `Branch dicari dari ${chosen[0].name}; dicatat untuk semua service terpilih.`
                : undefined
          }
        >
          <BranchCombobox project={branchProject} value={branch} onChange={setBranch} />
        </Field>

        <Field
          icon={<TicketIcon width={14} height={14} />}
          label={<>Tiket <span className="font-normal text-base-content/50">· opsional</span></>}
          hint={
            ticketErr ? (
              <span className="text-error">{ticketErr}</span>
            ) : sessionTicket && !hasTicket(ticket) ? (
              <>Ikut tiket sesimu: <span className="font-mono font-medium">{ticketInfo(sessionTicket).label}</span>. Isi untuk menggantinya.</>
            ) : (
              <>Kode tampil di kartu dan notifikasi Teams; semua orang bisa klik untuk membuka tiketnya. Link task Planner: ⋯ → Salin link ke tugas.</>
            )
          }
        >
          <TicketInputs value={ticket} onChange={setTicket} />
        </Field>

        <Field label={<>Keperluan {indefinite && <span className="text-warning">*</span>}</>}>
          <input
            className="input w-full"
            required={indefinite}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder={indefinite ? 'Integrasi payment gateway, sprint 24' : 'QA bareng tim payment'}
          />
        </Field>

        <Field
          icon={<UsersIcon width={14} height={14} />}
          label="Anggota tim"
          hint="Mereka juga boleh deploy selama claim ini aktif."
        >
          <PeoplePicker value={members} onChange={setMembers} exclude={[me.username]} />
        </Field>

        {claim.error && (
          <div role="alert" className="alert alert-error alert-soft text-sm">
            {claim.error.message}
          </div>
        )}

        <div className="modal-action mt-2">
          <button type="button" className="btn btn-ghost h-11" onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="btn btn-primary h-11 px-6 text-[15px]" disabled={claim.isPending || !ready}>
            {claim.isPending ? <span className="loading loading-spinner loading-sm" /> : <LockIcon width={17} height={17} className="btn-nudge" />}
            {effectiveScope === 'env'
              ? 'Claim seluruh env'
              : effectiveScope === 'fe'
                ? fe
                  ? 'Frontend sedang dipakai'
                  : `Claim Frontend${feService ? ` (${feService.name})` : ''}`
                : be
                  ? 'Backend sedang dipakai'
                  : chosen.length === 0
                    ? myBE
                      ? 'Pilih service'
                      : 'Claim Backend'
                    : chosen.length === 1
                      ? `Claim ${chosen[0].name}`
                      : `Claim ${chosen.length} service`}
          </button>
        </div>
      </form>
      <form method="dialog" className="modal-backdrop">
        <button aria-label="Tutup">tutup</button>
      </form>
    </dialog>
  )
}

function ServiceTile({
  service: s,
  holder,
  on,
  onToggle,
  queue,
  radio = false,
}: {
  service: AppService
  holder?: string
  radio?: boolean
  on: boolean
  onToggle: () => void
  queue: ReactNode
}) {
  return (
    <li className="min-w-0">
      <label
        className={`flex min-w-0 items-center gap-2.5 rounded-field border px-3 py-2 transition-colors ${
          holder
            ? 'cursor-default border-base-content/8 bg-base-content/[0.02]'
            : on
              ? 'cursor-pointer border-primary/50 bg-primary/8'
              : 'cursor-pointer border-base-300 hover:border-base-content/25'
        }`}
      >
        <input
          type={radio ? 'radio' : 'checkbox'}
          name={radio ? 'fe-service' : undefined}
          className={radio ? 'radio radio-sm radio-primary' : 'checkbox checkbox-sm checkbox-primary'}
          checked={on}
          disabled={!!holder}
          onChange={onToggle}
        />
        <span className={`min-w-0 flex-1 ${holder ? 'opacity-60' : ''}`}>
          <Truncate text={s.name} className="text-sm font-medium" />
          <Truncate
            text={holder ? `dipakai @${holder}` : s.project}
            className={`text-xs ${holder ? 'text-info' : 'font-mono text-base-content/50'}`}
          />
        </span>
        {holder && queue}
      </label>
    </li>
  )
}
