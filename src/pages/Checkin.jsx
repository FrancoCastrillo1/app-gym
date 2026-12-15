import { useEffect, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { fmtDate, localISO, postOrQueue } from '../api'
import { useAuth } from '../App.jsx'

// Se abre desde la notificación: /checkin?date=AAAA-MM-DD&went=yes|no
export default function Checkin() {
  const [params] = useSearchParams()
  const { showToast } = useAuth()
  const date = params.get('date') || localISO()
  const went = params.get('went')
  const [done, setDone] = useState(false)

  async function answer(value) {
    await postOrQueue('/checkins', { date, went: value })
    showToast({ text: value ? '¡Bien ahí! 💪' : 'Anotado como día fallido. Mañana se recupera.' })
    setDone(true)
  }

  useEffect(() => {
    if (went === 'yes' || went === 'no') answer(went === 'yes')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (done) return <Navigate to="/" replace />
  if (went) return <div className="page"><div className="spinner" /></div>
  return (
    <div className="page">
      <div className="card checkin-card big">
        <h2>¿Fuiste al gimnasio el {fmtDate(date, { weekday: 'long', day: 'numeric' })}?</h2>
        <div className="row gap">
          <button className="btn ghost grow" onClick={() => answer(false)}>No fui</button>
          <button className="btn primary grow" onClick={() => answer(true)}>Sí, fui 💪</button>
        </div>
      </div>
    </div>
  )
}
