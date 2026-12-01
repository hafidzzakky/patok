import { useState } from 'react'
import { loginUrl } from '../api/auth'
import { useAuthMode } from '../api/queries'
import { GitLabIcon, PatokIcon } from '../components/icons'

export function Login() {
  const mode = useAuthMode()
  const [user, setUser] = useState('')

  return (
    <div className="grid min-h-screen place-items-center p-4">
      <div className="w-full max-w-sm">
        <p className="flex items-center gap-2 font-semibold tracking-tight">
          <PatokIcon width={20} height={20} className="text-primary" /> Patok
        </p>
        <h1 className="mt-6 text-2xl font-semibold tracking-tight">Masuk</h1>
        <p className="mt-1 text-base-content/60">Patok environment dev sebelum deploy, supaya tidak saling timpa.</p>

        <div className="mt-8">
          {mode.data?.mode === 'dev' ? (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault()
                window.location.href = loginUrl('dev', user)
              }}
            >
              <div className="space-y-1.5">
                <label htmlFor="dev-user" className="text-sm font-medium">
                  Username GitLab
                </label>
                <input id="dev-user" className="input w-full" required value={user} onChange={(e) => setUser(e.target.value)} placeholder="andi" />
                <p className="text-[13px] text-base-content/60">Mode dev: tanpa password, hanya untuk lokal.</p>
              </div>
              <button className="btn btn-primary w-full">Masuk</button>
            </form>
          ) : (
            <a className="btn btn-primary w-full" href={loginUrl('gitlab')}>
              <GitLabIcon /> Masuk dengan GitLab
            </a>
          )}
        </div>
      </div>
    </div>
  )
}
