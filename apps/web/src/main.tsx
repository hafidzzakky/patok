import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { ApiError } from './api/client'
import { useMe } from './api/queries'
import { Layout } from './components/Layout'
import { ToastProvider } from './components/Toast'
import { Admin } from './pages/Admin'
import { Dashboard } from './pages/Dashboard'
import { EnvDetail } from './pages/EnvDetail'
import { Login } from './pages/Login'
import './index.css'

// The load entrance (.enter, keyframes "rise") plays once per element: when it finishes the class
// is removed, so hiding and showing an element again (a filter, a search) does not replay it.
document.addEventListener('animationend', (e) => {
  if (e.animationName === 'rise' && e.target instanceof HTMLElement) e.target.classList.remove('enter')
})

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 10_000 },
  },
})

function App() {
  const me = useMe()

  if (me.isPending)
    return (
      <div className="grid min-h-screen place-items-center">
        <span className="loading loading-ring loading-lg text-primary" />
      </div>
    )
  if (me.error instanceof ApiError && me.error.status === 401)
    return <Login next={window.location.pathname + window.location.search} />
  if (me.error)
    return (
      <div className="grid min-h-screen place-items-center p-4">
        <div role="alert" className="alert alert-error max-w-md">
          Tidak bisa menghubungi server: {me.error.message}
        </div>
      </div>
    )

  return (
    <Routes>
      <Route element={<Layout user={me.data.user} />}>
        <Route index element={<Dashboard me={me.data} />} />
        <Route path="env/:name" element={<EnvDetail me={me.data} />} />
        {me.data.user.isAdmin && <Route path="admin" element={<Admin />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </ToastProvider>
      <ReactQueryDevtools initialIsOpen={false} />
    </QueryClientProvider>
  </StrictMode>,
)
