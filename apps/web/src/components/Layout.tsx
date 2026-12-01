import { NavLink, Outlet } from 'react-router-dom'
import { useLogout } from '../api/queries'
import type { User } from '../api/types'
import { Avatar } from './Avatar'
import { LockIcon } from './icons'
import { ThemeMenu } from './ThemeMenu'

export function Layout({ user }: { user: User }) {
  const logout = useLogout()
  const link = ({ isActive }: { isActive: boolean }) => (isActive ? 'bg-primary/10 font-medium text-primary' : '')

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-base-300 bg-base-100/80 backdrop-blur">
        <div className="navbar mx-auto max-w-7xl gap-2 px-4">
          <div className="flex-1 gap-2 sm:flex sm:items-center sm:gap-6">
            <NavLink to="/" className="flex items-center gap-2.5">
              <span className="grid size-9 place-items-center rounded-xl bg-linear-to-br from-primary to-secondary text-primary-content shadow-sm">
                <LockIcon />
              </span>
              <span className="text-lg font-bold tracking-tight">Env Lock</span>
            </NavLink>
            <ul className="menu menu-horizontal hidden gap-1 px-0 sm:flex">
              <li>
                <NavLink to="/" end className={link}>
                  Dashboard
                </NavLink>
              </li>
              {user.isAdmin && (
                <li>
                  <NavLink to="/admin" className={link}>
                    Admin
                  </NavLink>
                </li>
              )}
            </ul>
          </div>

          <ThemeMenu />

          <div className="dropdown dropdown-end">
            <div tabIndex={0} role="button" className="btn btn-ghost gap-2 px-2">
              <Avatar username={user.username} src={user.avatarUrl} size="sm" />
              <span className="hidden text-sm font-medium sm:inline">@{user.username}</span>
            </div>
            <ul tabIndex={0} className="menu dropdown-content z-40 mt-2 w-56 rounded-box border border-base-300 bg-base-100 p-2 shadow-lg">
              <li className="menu-title">
                <span>
                  {user.name || user.username}
                  {user.isAdmin && <span className="badge badge-primary badge-xs ml-2">admin</span>}
                </span>
              </li>
              {user.isAdmin && (
                <li className="sm:hidden">
                  <NavLink to="/admin">Admin</NavLink>
                </li>
              )}
              <li>
                <button onClick={() => logout.mutate()}>Keluar</button>
              </li>
            </ul>
          </div>
        </div>
      </header>

      <main className="page-glow">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:py-8">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
