import { useState } from 'react'
import { loginUrl } from '../api/auth'
import { useAuthMode } from '../api/queries'
import { GitLabIcon, LockIcon } from '../components/icons'

export function Login() {
  const mode = useAuthMode()
  const [user, setUser] = useState('')

  return (
    <div className="page-glow grid min-h-screen place-items-center p-4">
      <div className="card w-full max-w-md border border-base-300 bg-base-100 shadow-xl">
        <div className="card-body items-center gap-5 text-center">
          <span className="grid size-16 place-items-center rounded-2xl bg-linear-to-br from-primary to-secondary text-primary-content shadow-lg">
            <LockIcon width={30} height={30} />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Env Lock</h1>
            <p className="mt-1 text-base-content/60">Lihat dan claim environment dev sebelum deploy, supaya tidak saling timpa.</p>
          </div>
          {mode.data?.mode === 'dev' ? (
            <form
              className="w-full space-y-3 text-left"
              onSubmit={(e) => {
                e.preventDefault()
                window.location.href = loginUrl('dev', user)
              }}
            >
              <fieldset className="fieldset">
                <legend className="fieldset-legend">Username GitLab</legend>
                <input className="input w-full" required value={user} onChange={(e) => setUser(e.target.value)} placeholder="andi" />
                <p className="text-xs text-base-content/60">Mode dev: login tanpa password, hanya untuk lokal.</p>
              </fieldset>
              <button className="btn btn-primary w-full">Masuk</button>
            </form>
          ) : (
            <a className="btn btn-primary btn-wide" href={loginUrl('gitlab')}>
              <GitLabIcon /> Masuk dengan GitLab
            </a>
          )}
        </div>
      </div>
    </div>
  )
}
