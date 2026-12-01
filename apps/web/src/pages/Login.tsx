import { useState } from 'react'
import { loginUrl } from '../api/auth'
import { useAuthMode } from '../api/queries'

export function Login() {
  const mode = useAuthMode()
  const [user, setUser] = useState('')

  return (
    <div className="login">
      <div className="panel stack">
        <h1>🔒 Env Lock</h1>
        <p className="muted">Lihat dan claim environment dev sebelum deploy, supaya tidak saling timpa.</p>
        {mode.data?.mode === 'dev' ? (
          <form
            className="stack-sm"
            onSubmit={(e) => {
              e.preventDefault()
              window.location.href = loginUrl('dev', user)
            }}
          >
            <label className="stack-sm">
              <span>Username GitLab (mode dev)</span>
              <input required value={user} onChange={(e) => setUser(e.target.value)} placeholder="andi" />
            </label>
            <button className="btn primary">Masuk</button>
          </form>
        ) : (
          <a className="btn primary" href={loginUrl('gitlab')}>
            Masuk dengan GitLab
          </a>
        )}
      </div>
    </div>
  )
}
