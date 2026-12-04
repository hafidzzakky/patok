import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { loginUrl } from '../api/auth'
import { useAuthMode } from '../api/queries'
import { Topo } from '../components/CardOrnaments'
import { GitLabIcon, LockIcon, PatokIcon, RocketIcon, UnlockIcon } from '../components/icons'

const POINTS: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <UnlockIcon width={16} height={16} />, title: 'Lihat yang kosong', text: 'Status semua env dev, siapa memakai apa, dan sampai kapan.' },
  { icon: <LockIcon width={16} height={16} />, title: 'Patok sebelum deploy', text: 'Tandai env-mu, dengan batas waktu atau tanpa batas untuk tim.' },
  { icon: <RocketIcon width={16} height={16} />, title: 'Tidak saling timpa', text: 'Pipeline GitLab menolak deploy ke env milik orang lain.' },
]

export function Login({ next = '/' }: { next?: string }) {
  const target = next.match(/^\/env\/([^/?#]+)/)?.[1]
  const mode = useAuthMode()
  const [user, setUser] = useState('')

  // Line the ticket holes up with the dashed rule, as on the env cards.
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
  }, [mode.data?.mode])

  return (
    <div className="login-bg relative grid min-h-screen place-items-center overflow-hidden px-4 py-10">
      {/* Big field-map contours in two corners of the page. */}
      <div className="login-topo login-topo--tr" aria-hidden>
        <Topo seed="patok-login-a" />
      </div>
      <div className="login-topo login-topo--bl" aria-hidden>
        <Topo seed="patok-login-b" />
      </div>
      <span className="login-word" aria-hidden>
        patok
      </span>

      <main className="w-full max-w-[26rem]">
        <section
          ref={cardRef}
          aria-labelledby="login-h"
          data-status="mine"
          className="enter surface env-card login-card"
          style={{ '--tint': 'var(--color-primary)', '--i': 0 } as CSSProperties}
        >
          <Topo seed="patok" />
          <span className="ticket-hole ticket-hole--l" aria-hidden />
          <span className="ticket-hole ticket-hole--r" aria-hidden />

          <div className="p-7 sm:p-8">
            <div className="flex items-center gap-3">
              <span className="grid size-12 place-items-center rounded-2xl bg-primary text-primary-content shadow-[0_8px_20px_-8px_var(--color-primary)]">
                <PatokIcon width={24} height={24} />
              </span>
              <span className="text-lg font-semibold tracking-tight">Patok</span>
            </div>

            {target ? (
              <h1 id="login-h" className="mt-7 text-[28px] leading-tight font-semibold tracking-tight">
                Masuk untuk membuka
                <br />
                <span className="font-mono text-[26px] text-primary">{decodeURIComponent(target)}</span>
              </h1>
            ) : (
              <h1 id="login-h" className="mt-7 text-[28px] leading-tight font-semibold tracking-tight">
                Patok env-mu
                <br />
                <span className="text-base-content/45">sebelum deploy.</span>
              </h1>
            )}

            <ul className="mt-6 space-y-3.5">
              {POINTS.map((p, i) => (
                <li key={p.title} className="enter flex gap-3" style={{ '--i': 2 + i } as CSSProperties}>
                  <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-primary/12 text-primary" aria-hidden>
                    {p.icon}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{p.title}</p>
                    <p className="text-sm text-base-content/60">{p.text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div ref={ruleRef} className="ticket-rule" aria-hidden />

          <div className="enter p-7 sm:p-8" style={{ '--i': 5 } as CSSProperties}>
            {mode.data?.mode === 'dev' ? (
              <form
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault()
                  window.location.href = loginUrl('dev', user, next)
                }}
              >
                <div className="space-y-1.5">
                  <label htmlFor="dev-user" className="text-sm font-medium">
                    Username GitLab
                  </label>
                  <input id="dev-user" className="input h-11 w-full" required value={user} onChange={(e) => setUser(e.target.value)} placeholder="andi" />
                  <p className="text-[13px] text-base-content/55">Mode dev: tanpa password, hanya untuk lokal.</p>
                </div>
                <button className="btn btn-primary h-12 w-full text-base">
                  <PatokIcon width={18} height={18} className="btn-nudge" />
                  Masuk
                </button>
              </form>
            ) : (
              <>
                <a className="btn btn-primary h-12 w-full text-base" href={loginUrl('gitlab', undefined, next)}>
                  <GitLabIcon width={20} height={20} className="btn-nudge" />
                  Masuk dengan GitLab
                </a>
                <p className="mt-3 text-center text-[13px] text-base-content/55">
                  Memakai akun GitLab kantor. Username-nya sama dengan yang dipakai pipeline.
                </p>
              </>
            )}
          </div>
        </section>
      </main>
    </div>
  )
}
