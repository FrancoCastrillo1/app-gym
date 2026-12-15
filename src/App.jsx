import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { Navigate, NavLink, Route, Routes } from 'react-router-dom'
import { flushOutbox, fmtKg, get, getToken, pendingCount, writeCache } from './api'
import Login from './pages/Login.jsx'
import Onboarding from './pages/Onboarding.jsx'
import Home from './pages/Home.jsx'
import Workout from './pages/Workout.jsx'
import Progress from './pages/Progress.jsx'
import Body from './pages/Body.jsx'
import Profile from './pages/Profile.jsx'
import Checkin from './pages/Checkin.jsx'
import { RoutineEditor, RoutineList } from './pages/Routines.jsx'
import { Icon } from './components/Icon.jsx'

const AuthCtx = createContext(null)
export const useAuth = () => useContext(AuthCtx)

export default function App() {
  const [user, setUser] = useState(undefined) // undefined = cargando
  const [toast, setToast] = useState(null)
  const [online, setOnline] = useState(navigator.onLine)
  const [pending, setPending] = useState(pendingCount())

  const loadMe = useCallback(async () => {
    if (!getToken()) return setUser(null)
    try {
      setUser(await get('/me'))
    } catch {
      setUser(null)
    }
  }, [])

  useEffect(() => {
    loadMe()
    flushOutbox()
  }, [loadMe])

  // Guardamos el usuario para poder abrir la app sin conexión
  useEffect(() => {
    if (user) writeCache('/me', user)
  }, [user])

  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    const pr = (e) => {
      const r = e.detail
      setToast({ kind: 'pr', text: `¡Nuevo récord en ${r.exercise_name}! ${r.weight > 0 ? `${fmtKg(r.weight)} kg` : 'peso corporal'} × ${r.reps}` })
    }
    const ob = (e) => setPending(e.detail)
    const err = (e) => setToast({ text: e.detail || 'Algo salió mal' })
    window.addEventListener('app-error', err)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    window.addEventListener('new-pr', pr)
    window.addEventListener('outbox-change', ob)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
      window.removeEventListener('new-pr', pr)
      window.removeEventListener('outbox-change', ob)
      window.removeEventListener('app-error', err)
    }
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), toast.kind === 'pr' ? 5000 : 3000)
    return () => clearTimeout(t)
  }, [toast])

  if (user === undefined) return <div className="splash"><div className="spinner" /></div>

  return (
    <AuthCtx.Provider value={{ user, setUser, reload: loadMe, showToast: setToast }}>
      {(!online || pending > 0) && user && (
        <div className="offline-bar">
          {!online ? 'Sin conexión' : 'Sincronizando'}
          {pending > 0 && ` · ${pending} cambio${pending > 1 ? 's' : ''} por subir`}
        </div>
      )}
      {!user ? (
        <Routes>
          <Route path="*" element={<Login />} />
        </Routes>
      ) : !user.onboarded ? (
        <Routes>
          <Route path="*" element={<Onboarding first />} />
        </Routes>
      ) : (
        <div className="app">
          <main className="content">
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/entrenar/:dayIndex" element={<Workout />} />
              <Route path="/progreso" element={<Progress />} />
              <Route path="/progreso/:exerciseId" element={<Progress />} />
              <Route path="/peso" element={<Body />} />
              <Route path="/perfil" element={<Profile />} />
              <Route path="/perfil/ejercicios" element={<Onboarding />} />
              <Route path="/checkin" element={<Checkin />} />
              <Route path="/rutinas" element={<RoutineList />} />
              <Route path="/rutinas/nueva" element={<RoutineEditor />} />
              <Route path="/rutinas/:id" element={<RoutineEditor />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </main>
          <nav className="tabbar">
            <NavLink to="/" end><Icon name="home" /><span>Hoy</span></NavLink>
            <NavLink to="/progreso"><Icon name="chart" /><span>Progreso</span></NavLink>
            <NavLink to="/peso"><Icon name="scale" /><span>Peso</span></NavLink>
            <NavLink to="/perfil"><Icon name="user" /><span>Perfil</span></NavLink>
          </nav>
        </div>
      )}
      {toast && (
        <div className={`toast ${toast.kind || ''}`} onClick={() => setToast(null)}>
          {toast.kind === 'pr' && <span className="toast-trophy">🏆</span>}
          {toast.text}
        </div>
      )}
    </AuthCtx.Provider>
  )
}
