import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useClaim } from '../api/queries'
import type { Policy } from '../api/types'
import { formatDuration } from '../lib/time'

const PRESETS = [60, 120, 240, 480]

interface Props {
  envName: string | null
  policy: Policy
  onClose: () => void
}

export function ClaimDialog({ envName, policy, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const claim = useClaim()
  const [minutes, setMinutes] = useState(policy.defaultClaimMinutes)
  const [branch, setBranch] = useState('')
  const [purpose, setPurpose] = useState('')

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (envName) {
      setMinutes(policy.defaultClaimMinutes)
      setBranch('')
      setPurpose('')
      claim.reset()
      d.showModal()
    } else if (d.open) {
      d.close()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [envName])

  const presets = Array.from(new Set([...PRESETS, policy.defaultClaimMinutes]))
    .filter((m) => m <= policy.maxClaimMinutes)
    .sort((a, b) => a - b)

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!envName) return
    claim.mutate({ name: envName, durationMinutes: minutes, branch, purpose }, { onSuccess: onClose })
  }

  return (
    <dialog ref={ref} className="dialog" onClose={onClose}>
      <form onSubmit={submit} className="stack">
        <h2>Claim {envName}</h2>

        <fieldset className="stack-sm">
          <legend>Durasi</legend>
          <div className="chips">
            {presets.map((m) => (
              <button
                type="button"
                key={m}
                className={`chip ${m === minutes ? 'chip-on' : ''}`}
                onClick={() => setMinutes(m)}
              >
                {formatDuration(m)}
              </button>
            ))}
          </div>
          <p className="muted small">Otomatis dilepas setelah waktu habis. Pengingat dikirim ke Teams 30 menit sebelumnya.</p>
        </fieldset>

        <label className="stack-sm">
          <span>Branch</span>
          <input value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="feat/payment-retry" />
        </label>
        <label className="stack-sm">
          <span>Keperluan (opsional)</span>
          <input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="QA bareng tim payment" />
        </label>

        {claim.error && <p className="error">{claim.error.message}</p>}

        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="btn primary" disabled={claim.isPending}>
            {claim.isPending ? 'Menyimpan…' : 'Claim'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
