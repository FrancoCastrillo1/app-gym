import { useEffect, useState } from 'react'
import { get, post, setToken } from '../api'
import { useAuth } from '../App.jsx'

export default function Login() {
  const { setUser } = useAuth()
  const [mode, setMode] = useState('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [needsCode, setNeedsCode] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    get('/config').then((c) => setNeedsCode(c.registration_code_required)).catch(() => {})
  }, [])

  async function submit(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const res = await post(mode === 'login' ? '/auth/login' : '/auth/register', { username, password, code })
      setToken(res.token)
      setUser(res.user)
    } catch (err) {
      setError(err.status ? err.message : 'No hay conexión con el servidor')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login">
      <div className="login-hero">
        <img src="/icon-192.png" alt="" className="login-logo" />
        <h1>Gym Tracker</h1>
        <p>Tu rutina, tus pesos y tu progreso, semana a semana.</p>
      </div>
      <form className="card login-card" onSubmit={submit}>
        <div className="segmented">
          <button type="button" className={mode === 'login' ? 'on' : ''} onClick={() => setMode('login')}>Entrar</button>
          <button type="button" className={mode === 'register' ? 'on' : ''} onClick={() => setMode('register')}>Crear cuenta</button>
        </div>
        <label>Usuario
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none"
            autoComplete="username" required />
        </label>
        <label>Contraseña
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required />
        </label>
        {mode === 'register' && needsCode && (
          <label>Código de invitación
            <input value={code} onChange={(e) => setCode(e.target.value)} required />
          </label>
        )}
        {error && <p className="error">{error}</p>}
        <button className="btn primary block" disabled={busy}>
          {busy ? '...' : mode === 'login' ? 'Entrar' : 'Crear cuenta'}
        </button>
      </form>
    </div>
  )
}
