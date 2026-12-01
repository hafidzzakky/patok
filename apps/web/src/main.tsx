import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { ApiError } from './api/client'
import { useMe } from './api/queries'
import { Layout } from './components/Layout'
import { Admin } from './pages/Admin'
import { Dashboard } from './pages/Dashboard'
import { EnvDetail } from './pages/EnvDetail'
import { Login } from './pages/Login'
import './styles.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 10_000 },
  },
})

function App() {
  const me = useMe()

  if (me.isPending) return <p className="muted center">Memuat…</p>
  if (me.error instanceof ApiError && me.error.status === 401) return <Login />
  if (me.error) return <p className="error center">Tidak bisa menghubungi server: {me.error.message}</p>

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
      <BrowserRouter>
        <App />
      </BrowserRouter>
      <ReactQueryDevtools initialIsOpen={false} />
    </QueryClientProvider>
  </StrictMode>,
)
