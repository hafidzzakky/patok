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
import { canDeploy, scopeName, serviceClaims, sessions, wholeClaim } from './status'
import { ticketError, ticketInfo } from './Ticket'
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

type Scope = 'service' | 'env'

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
  const [scope, setScope] = useState<Scope>('service')
  const [picked, setPicked] = useState<number[]>([])
  const [envServiceId, setEnvServiceId] = useState(0)
  const [minutes, setMinutes] = useState(policy.defaultClaimMinutes)
  const [branch, setBranch] = useState('')
  const [purpose, setPurpose] = useState('')
  const [ticket, setTicket] = useState('')
  const [members, setMembers] = useState<string[]>([])

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (env) {
      setScope('service')
      setPicked([])
      setEnvServiceId(0)
      setMinutes(policy.defaultClaimMinutes)
      setBranch('')
      setPurpose('')
      setTicket('')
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
  // Without registered services, the only possible scope is the whole env.
  const effectiveScope: Scope = list.length === 0 ? 'env' : blockedWhole ? 'service' : scope
  const chosen = list.filter((s) => picked.includes(s.id))
  // BE devs pick several services, FE usually one: group the list by type when both are there.
  const groups = (['be', 'fe', 'other'] as ServiceKind[])
    .map((k) => ({ kind: k, items: list.filter((s) => (s.kind ?? 'other') === k) }))
    .filter((g) => g.items.length > 0)
  // My other service claims here: new ones join them (shared members and end time).
  const mySession = sessions(busy).find((x) => x.username.toLowerCase() === me.username.toLowerCase())
  const joining = effectiveScope === 'service' && !!mySession
  const branchProject =
    effectiveScope === 'env' ? list.find((s) => s.id === envServiceId)?.project : chosen[0]?.project

  const presets = Array.from(new Set([...PRESETS, policy.defaultClaimMinutes]))
    .filter((m) => m <= policy.maxClaimMinutes)
    .sort((a, b) => a - b)
  const options = policy.allowIndefinite ? [...presets, INDEFINITE] : presets
  const indefinite = minutes === INDEFINITE
  let untilMs = Date.now() + minutes * 60_000
  if (joining && mySession?.expiresAt) untilMs = Math.max(untilMs, new Date(mySession.expiresAt).getTime())
  const until = new Date(untilMs).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
  const ticketErr = ticketError(ticket)
  const ready = (effectiveScope === 'env' || chosen.length > 0) && !ticketErr
  // Joining my session keeps its ticket unless I type a new one.
  const sessionTicket = joining ? mySession?.ticket ?? '' : ''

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
          : { wholeEnv: false, serviceIds: picked }),
        ...(indefinite ? { indefinite: true } : { durationMinutes: minutes }),
        branch,
        purpose,
        ticket: ticket.trim(),
        members,
      },
      {
        onSuccess: (cs) => {
          const target = scopeName(env.name, effectiveScope === 'env' ? [] : cs.map((c) => c.service?.name ?? ''))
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
              : 'Hanya service yang kamu pilih yang terkunci; service lain di env ini tetap bisa dipakai orang lain.'}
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

        {list.length > 0 && (
          <Field icon={<LockIcon width={14} height={14} />} label="Yang dikunci">
            <Segmented
              label="Yang dikunci"
              fill
              value={effectiveScope}
              onChange={(v) => setScope(v)}
              options={[
                { value: 'service', label: 'Per service' },
                { value: 'env', label: 'Seluruh env', title: blockedWhole ? 'Ada service yang sedang dipakai' : undefined },
              ]}
            />
            {blockedWhole && scope === 'env' && (
              <p className="text-xs text-warning">Seluruh env tidak bisa dikunci selama ada service yang dipakai.</p>
            )}
          </Field>
        )}

        {effectiveScope === 'service' ? (
          <Field
            icon={<ServerIcon width={14} height={14} />}
            label={
              <>
                Service <span className="font-normal text-base-content/50">· boleh lebih dari satu</span>
              </>
            }
            hint="Project GitLab yang akan kamu deploy. Fitur lintas service? Pilih semuanya sekaligus."
          >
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
                        queue={
                          env && taken.get(s.id) && !canDeploy(taken.get(s.id)!, me) ? (
                            <QueueButton
                              env={env}
                              me={me}
                              serviceId={s.id}
                              label={`${env.name} (${s.name})`}
                              className="btn btn-ghost btn-xs h-7 shrink-0 gap-1 px-2 font-normal text-base-content/70"
                            />
                          ) : null
                        }
                      />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </Field>
        ) : (
          list.length > 0 && (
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
          )
        )}
        {list.length === 0 && (
          <p className="text-xs text-base-content/60">
            Belum ada service terdaftar di group ini, jadi claim berlaku untuk seluruh env. Service otomatis terdaftar
            saat pertama kali di-deploy lewat pipeline, atau bisa ditambah admin.
          </p>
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
            ) : sessionTicket && !ticket.trim() ? (
              <>Ikut tiket sesimu: <span className="font-medium">{ticketInfo(sessionTicket).label}</span>. Isi untuk menggantinya.</>
            ) : (
              <>Di Planner: buka task → <span className="font-medium">⋯</span> → <span className="font-medium">Salin link ke tugas</span>. Tampil di kartu dan notifikasi Teams.</>
            )
          }
        >
          <input
            className={`input w-full ${ticketErr ? 'input-error' : ''}`}
            value={ticket}
            onChange={(e) => setTicket(e.target.value)}
            placeholder="Tempel link task Planner, atau ID seperti MIN-123"
            inputMode="url"
            autoComplete="off"
          />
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
              : chosen.length === 0
                ? 'Pilih service'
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
}: {
  service: AppService
  holder?: string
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
          type="checkbox"
          className="checkbox checkbox-sm checkbox-primary"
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
