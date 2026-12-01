import { NavLink, Outlet } from 'react-router-dom'
import { useLogout } from '../api/queries'
import type { User } from '../api/types'

export function Layout({ user }: { user: User }) {
  const logout = useLogout()
  return (
    <div className="app">
      <header className="topbar">
        <NavLink to="/" className="brand">
          🔒 Env Lock
        </NavLink>
        <nav className="nav">
          <NavLink to="/" end>
            Dashboard
          </NavLink>
          {user.isAdmin && <NavLink to="/admin">Admin</NavLink>}
        </nav>
        <div className="me">
          {user.avatarUrl && <img src={user.avatarUrl} alt="" className="avatar" />}
          <span>@{user.username}</span>
          <button className="btn ghost small" onClick={() => logout.mutate()}>
            Keluar
          </button>
        </div>
      </header>
      <main className="content">
        <Outlet />
      </main>
    </div>
  )
}
