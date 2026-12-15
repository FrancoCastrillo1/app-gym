import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { get, logout, post, readCache } from '../api'
import { useAuth } from '../App.jsx'
import { enablePush, isIOS, isStandalone, pushStatus } from '../push'
import { Icon } from '../components/Icon.jsx'

export default function Profile() {
  const { user, showToast } = useAuth()
  const [pushOn, setPushOn] = useState(false)
  const [stats, setStats] = useState(readCache('/stats'))

  useEffect(() => {
    pushStatus().then(setPushOn)
    get('/stats').then(setStats).catch(() => {})
  }, [])

  async function turnOnPush() {
    try {
      await enablePush()
      setPushOn(true)
      await post('/push/test').catch(() => {})
      showToast({ text: 'Notificaciones activadas' })
    } catch (e) {
      showToast({ text: e.message })
    }
  }

  return (
    <div className="page">
      <h1 className="page-title">Perfil</h1>
      <div className="card profile-card">
        <div className="avatar">{user.username[0].toUpperCase()}</div>
        <div>
          <b>{user.username}</b>
          <p className="muted small">
            {stats?.sessions_total ?? 0} entrenamientos · mejor racha {stats?.streak?.best ?? 0} semanas
          </p>
        </div>
      </div>

      <div className="card">
        <h3><Icon name="bell" size={18} /> Recordatorio diario</h3>
        <p className="muted">A las 20 hs, los días que te tocaba entrenar, te preguntamos si fuiste. Si decís que no, suma un día fallido.</p>
        {pushOn ? (
          <p className="ok">✓ Activado en este dispositivo</p>
        ) : (
          <button className="btn primary block" onClick={turnOnPush}>Activar notificaciones</button>
        )}
        {isIOS() && !isStandalone() && (
          <p className="muted small">En iPhone: tocá Compartir → "Agregar a inicio" y abrí la app desde el ícono para poder recibir notificaciones.</p>
        )}
      </div>

      <div className="card list-card">
        <Link to="/rutinas" className="day-row">
          <span className="day-info"><b>Mis rutinas</b><small>Creá rutinas con tus propios ejercicios</small></span>
          <span className="chev">›</span>
        </Link>
        <Link to="/perfil/ejercicios" className="day-row">
          <span className="day-info"><b>Mis ejercicios preferidos</b><small>Cambiá qué ejercicio hacés en cada grupo</small></span>
          <span className="chev">›</span>
        </Link>
      </div>

      <button className="btn ghost block" onClick={logout}>Cerrar sesión</button>
    </div>
  )
}
