import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { WEEKDAYS, fmtDate, get, localISO, postOrQueue, put, readCache, writeCache } from '../api'
import { useAuth } from '../App.jsx'
import WeekSetup from '../components/WeekSetup.jsx'
import { Icon } from '../components/Icon.jsx'

export default function Home() {
  const { user, showToast } = useAuth()
  const today = localISO()
  const weekPath = `/week?date=${today}`
  const [week, setWeek] = useState(readCache(weekPath))
  const [stats, setStats] = useState(readCache('/stats'))
  const [pending, setPending] = useState([])
  const [body, setBody] = useState(readCache('/body'))
  const [catalog, setCatalog] = useState(readCache('/catalog'))
  const [customRoutines, setCustomRoutines] = useState(readCache('/routines'))
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [answeredToday, setAnsweredToday] = useState(false)

  const load = useCallback(() => {
    get(weekPath).then(setWeek).catch(() => {})
    get('/stats').then(setStats).catch(() => {})
    get(`/checkins/pending?date=${today}`).then((r) => setPending(r.pending)).catch(() => {})
    get('/body').then(setBody).catch(() => {})
    get('/catalog').then(setCatalog).catch(() => {})
    get('/routines').then(setCustomRoutines).catch(() => {})
  }, [weekPath, today])

  useEffect(load, [load])

  async function saveWeek(cfg) {
    setBusy(true)
    try {
      const w = await put('/week', { ...cfg, date: today })
      writeCache(weekPath, w)
      setWeek(w)
      setEditing(false)
    } catch (e) {
      showToast({ text: e.status ? e.message : 'Necesitás conexión para armar la semana' })
    } finally {
      setBusy(false)
    }
  }

  async function answer(date, went) {
    const res = await postOrQueue('/checkins', { date, went })
    setPending((p) => p.filter((d) => d !== date))
    if (date === today) setAnsweredToday(true)
    if (!res.queued) setStats(res)
    showToast({ text: went ? '¡Bien ahí! 💪' : 'Anotado. Mañana se recupera.' })
  }

  const hour = new Date().getHours()
  const todayDay = week?.days?.[week.today_index]
  const trainedToday = week?.days?.some((d) => d.done_date === today)
  const showTodayCheckin = week?.configured && week.today_planned && !trainedToday && !answeredToday && hour >= 19
  const needsWeighIn = body?.goal && !body.weighed_this_week && new Date().getDay() % 6 === 0 // sábado o domingo

  return (
    <div className="page home">
      <header className="hero">
        <p className="hero-date">{fmtDate(today, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <h1>Hola, {user.username}</h1>
      </header>

      <div className="stats">
        <div className="stat">
          <Icon name="flame" />
          <b>{stats?.streak?.current ?? 0}</b>
          <span>semanas seguidas</span>
        </div>
        <div className="stat">
          <Icon name="check" />
          <b>{week?.configured ? `${week.sessions_done}/${week.days_count}` : '-'}</b>
          <span>esta semana</span>
        </div>
        <div className={`stat ${stats?.missed ? 'bad' : ''}`}>
          <Icon name="x" />
          <b>{stats?.missed ?? 0}</b>
          <span>días fallidos</span>
        </div>
      </div>

      {pending.map((d) => (
        <div key={d} className="card checkin-card">
          <p>¿Fuiste al gimnasio el <b>{fmtDate(d, { weekday: 'long', day: 'numeric' })}</b>?</p>
          <div className="row gap">
            <button className="btn ghost grow" onClick={() => answer(d, false)}>No fui</button>
            <button className="btn primary grow" onClick={() => answer(d, true)}>Sí, fui</button>
          </div>
        </div>
      ))}

      {showTodayCheckin && (
        <div className="card checkin-card">
          <p>Hoy te tocaba entrenar. <b>¿Fuiste?</b></p>
          <div className="row gap">
            <button className="btn ghost grow" onClick={() => answer(today, false)}>No fui</button>
            <button className="btn primary grow" onClick={() => answer(today, true)}>Sí, fui</button>
          </div>
        </div>
      )}

      {needsWeighIn && (
        <Link to="/peso" className="card banner">
          <span>⚖️</span>
          <div><b>Pesaje semanal</b><p>Anotá tu peso para ver cuánto avanzaste.</p></div>
        </Link>
      )}

      {!week ? (
        <div className="card"><div className="spinner" /></div>
      ) : !week.configured || editing ? (
        <WeekSetup
          key={Array.isArray(customRoutines) ? customRoutines.length : 0}
          initialCount={week.days_count || week.last_days_count}
          initialDays={week.exact_days || week.last_exact_days || []}
          routines={catalog?.routines || []}
          customRoutines={Array.isArray(customRoutines) ? customRoutines : []}
          initialRoutineId={week.configured ? week.routine_id : week.last_routine_id}
          lockCount={editing && week.days?.some((d) => d.done)}
          onSave={saveWeek}
          onCancel={editing ? () => setEditing(false) : null}
          busy={busy}
        />
      ) : (
        <>
          {todayDay && (
            <div className="card today-card">
              <p className="eyebrow">
                {week.exact_days.length && !week.exact_days.includes((new Date().getDay() + 6) % 7)
                  ? 'Hoy es descanso. Lo próximo:'
                  : todayDay.done ? 'Hoy entrenaste' : 'Hoy te toca'}
              </p>
              <h2>{todayDay.name}</h2>
              <p className="muted">{todayDay.groups ? `${todayDay.groups} · ` : ''}{todayDay.items.length} ejercicios</p>
              <Link className="btn primary block" to={`/entrenar/${todayDay.index}`}>
                {todayDay.done ? 'Ver / editar' : 'Empezar entrenamiento'}
              </Link>
            </div>
          )}
          {!todayDay && (
            <div className="card today-card done">
              <h2>¡Semana completa! 🔥</h2>
              <p className="muted">Hiciste todos los días que planeaste.</p>
            </div>
          )}

          <div className="section-head">
            <h3>Tu semana · {week.routine_name}</h3>
            <button className="link" onClick={() => setEditing(true)}>Cambiar</button>
          </div>
          <div className="day-list">
            {week.days.map((d) => (
              <Link key={d.index} to={`/entrenar/${d.index}`} className={`day-row ${d.done ? 'done' : ''}`}>
                <span className="day-check">{d.done ? <Icon name="check" size={18} /> : d.index + 1}</span>
                <span className="day-info">
                  <b>{d.name}</b>
                  <small>
                    {d.groups && <>{d.groups}<br /></>}
                    {d.weekday !== null ? WEEKDAYS[d.weekday] : 'Cualquier día'}
                    {d.done_date && ` · hecho el ${fmtDate(d.done_date, { weekday: 'short', day: 'numeric' })}`}
                  </small>
                </span>
                <span className="chev">›</span>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
