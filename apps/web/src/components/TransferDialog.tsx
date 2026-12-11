import { useEffect, useRef, useState } from 'react'
import { useSessionTransfer } from '../api/queries'
import type { Claim, Environment, QueueEntry } from '../api/types'
import { clock } from '../lib/time'
import { Avatar } from './Avatar'
import { KindBadge } from './KindBadge'
import { Modal } from './Modal'
import { PeoplePicker } from './Pickers'
import { Segmented } from './Segmented'
import { claimName, laneOf, scopeName, type Session } from './status'
import { useToast } from './Toast'
import { Truncate } from './Truncate'

/** Fresh time for the new holder; "keep" carries over what is left. */
const DURATIONS = [
  { value: 'keep', label: 'Sisa waktu', minutes: 0 },
  { value: '60', label: '1 jam', minutes: 60 },
  { value: '120', label: '2 jam', minutes: 120 },
  { value: '240', label: '4 jam', minutes: 240 },
] as const
type Duration = (typeof DURATIONS)[number]['value']

/** Does this queue entry wait for something the claim holds? */
const waitsFor = (q: QueueEntry, c: Claim) =>
  c.wholeEnv ? q.wholeEnv : q.fe ? laneOf(c) === 'fe' : q.be ? laneOf(c) === 'be' : !!q.service && q.service.id === c.service?.id

/**
 * Hands a session (or part of it) to someone else in one step, so nobody can take the FE lane or a
 * busy service in the gap a release and a new claim would leave. People queued for what is handed
 * over are offered first, in queue order.
 */
export function TransferDialog({
  env,
  session: x,
  open,
  onClose,
}: {
  env: Environment
  session: Session
  open: boolean
  onClose: () => void
}) {
  const transfer = useSessionTransfer()
  const toast = useToast()
  const [to, setTo] = useState('')
  const [picked, setPicked] = useState<number[]>(() => x.claims.map((c) => c.id))
  const [duration, setDuration] = useState<Duration>('keep')
  const cancelRef = useRef<HTMLButtonElement>(null)

  // Start fresh every time the dialog opens.
  useEffect(() => {
    if (!open) return
    setTo('')
    setPicked(x.claims.map((c) => c.id))
    setDuration('keep')
    transfer.reset()
    // showModal() focuses the search box, which pops its list (and the phone keyboard) over the dialog.
    requestAnimationFrame(() => cancelRef.current?.focus())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const chosen = x.claims.filter((c) => picked.includes(c.id))
  const waiting = env.queue
    .filter((q) => q.username.toLowerCase() !== x.username.toLowerCase() && chosen.some((c) => waitsFor(q, c)))
    .filter((q, i, all) => all.findIndex((o) => o.username.toLowerCase() === q.username.toLowerCase()) === i)
  const keepLabel = x.expiresAt ? `Sisa waktu (s/d ${clock(x.expiresAt)})` : 'Tanpa batas'
  const what = scopeName(env.name, chosen.map(claimName))
  const several = x.claims.length > 1

  function submit() {
    const minutes = DURATIONS.find((d) => d.value === duration)!.minutes
    transfer.mutate(
      {
        name: env.name,
        holder: x.username,
        to,
        claimIds: picked.length === x.claims.length ? undefined : picked,
        durationMinutes: minutes,
      },
      {
        onSuccess: () => {
          toast(`${what} diserahkan ke @${to}`)
          onClose()
        },
      },
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Serahkan ${scopeName(env.name, x.names)}`}
      description="Langsung pindah tangan tanpa jeda, jadi tidak bisa diserobot orang lain."
    >
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault()
          if (to && chosen.length) submit()
        }}
      >
        {several && (
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Yang diserahkan</legend>
            <div className="flex flex-wrap gap-2">
              {x.claims.map((c) => {
                const on = picked.includes(c.id)
                return (
                  <label
                    key={c.id}
                    className={`flex max-w-full cursor-pointer items-center gap-2 rounded-field border px-3 py-2 text-sm ${
                      on ? 'border-primary/50 bg-primary/5' : 'border-base-content/12'
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="checkbox checkbox-sm checkbox-primary"
                      checked={on}
                      onChange={() => setPicked(on ? picked.filter((id) => id !== c.id) : [...picked, c.id])}
                    />
                    <Truncate text={claimName(c)} className="font-medium" />
                    <KindBadge kind={laneOf(c)} />
                  </label>
                )
              })}
            </div>
          </fieldset>
        )}

        <div className="space-y-2">
          <p className="text-sm font-medium">Serahkan ke</p>
          {waiting.length > 0 && (
            <ul className="space-y-1.5" aria-label="Sedang antre">
              {waiting.map((q) => {
                const on = to.toLowerCase() === q.username.toLowerCase()
                return (
                  <li key={q.id}>
                    <button
                      type="button"
                      onClick={() => setTo(q.username)}
                      aria-pressed={on}
                      className={`flex w-full min-w-0 items-center gap-2.5 rounded-field border px-3 py-2 text-left text-sm ${
                        on ? 'border-primary/60 bg-primary/5' : 'border-base-content/12 hover:border-base-content/30'
                      }`}
                    >
                      <Avatar username={q.username} size="sm" />
                      <Truncate text={`@${q.username}`} className="font-medium" />
                      <span className="ml-auto shrink-0 text-xs text-base-content/55">
                        antre #{q.position} · {q.fe ? 'Frontend' : q.be ? 'Backend' : q.wholeEnv ? 'seluruh env' : q.service?.name}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          <PeoplePicker
            value={to && !waiting.some((q) => q.username.toLowerCase() === to.toLowerCase()) ? [to] : []}
            onChange={(v) => setTo(v[v.length - 1] ?? '')}
            exclude={[x.username]}
            placeholder={waiting.length ? 'Atau cari orang lain' : 'Cari nama atau username GitLab'}
          />
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">Waktu untuk penerima</p>
          <Segmented
            label="Waktu untuk penerima"
            fill
            value={duration}
            onChange={setDuration}
            options={DURATIONS.map((d) => ({ value: d.value, label: d.value === 'keep' ? 'Sisa waktu' : d.label, title: d.value === 'keep' ? keepLabel : undefined }))}
          />
          <p className="text-xs text-base-content/55">
            {duration === 'keep' ? keepLabel : `Mulai dari sekarang`}. Branch dikosongkan; tiket dan anggota tim ikut.
          </p>
        </div>

        {transfer.error && <p className="text-sm text-error">{transfer.error.message}</p>}

        <div className="flex gap-2">
          <button type="button" ref={cancelRef} className="btn h-11 flex-1 border-base-300 bg-base-100" onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="btn btn-primary h-11 flex-[1.6] min-w-0" disabled={!to || !chosen.length || transfer.isPending}>
            {transfer.isPending && <span className="loading loading-spinner loading-xs" />}
            <span className="truncate">{to ? `Serahkan ke @${to}` : 'Pilih penerima'}</span>
          </button>
        </div>
      </form>
    </Modal>
  )
}
