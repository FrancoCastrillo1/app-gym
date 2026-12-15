import { useEffect, useState } from 'react'
import { del, fmtDate, fmtKg, get, localISO, postOrQueue, put, readCache, writeCache } from '../api'
import { useAuth } from '../App.jsx'
import LineChartCard from '../components/LineChartCard.jsx'
import { Icon } from '../components/Icon.jsx'

export default function Body() {
  const { showToast } = useAuth()
  const [data, setData] = useState(readCache('/body'))
  const [editGoal, setEditGoal] = useState(false)
  const [weight, setWeight] = useState('')

  useEffect(() => {
    get('/body').then(setData).catch(() => {})
  }, [])

  function update(d) {
    setData(d)
    writeCache('/body', d)
  }

  async function addWeighIn(e) {
    e.preventDefault()
    const w = Number(weight.replace(',', '.'))
    if (!w) return
    const res = await postOrQueue('/weighins', { date: localISO(), weight: w })
    setWeight('')
    if (res.queued) {
      showToast({ text: 'Guardado sin conexión. Se sube cuando vuelva la señal.' })
      update({ ...data, weighed_this_week: true, weighins: [...data.weighins, { id: 'tmp', date: localISO(), weight: w }] })
    } else {
      update(res)
      const g = res.goal
      if (g?.last_change_pct !== null && g?.last_change_pct !== undefined) {
        showToast({ text: g.last_change_pct >= 0 ? `¡Avanzaste ${fmtKg(g.last_change_pct)}% hacia tu meta!` : `Retrocediste ${fmtKg(-g.last_change_pct)}% esta vez. ¡A seguir!` })
      }
    }
  }

  async function remove(id) {
    try {
      update(await del(`/weighins/${id}`))
    } catch {
      showToast({ text: 'Necesitás conexión para borrar' })
    }
  }

  if (!data) return <div className="page"><div className="spinner" /></div>
  const g = data.goal

  return (
    <div className="page body-page">
      <h1 className="page-title">Peso corporal</h1>
      {(!g || editGoal) ? (
        <GoalForm goal={g} onSaved={(d) => { update(d); setEditGoal(false) }} onCancel={g ? () => setEditGoal(false) : null} />
      ) : (
        <>
          <div className="card goal-card">
            <p className="eyebrow">Avance hacia tu meta</p>
            <div className="goal-pct">
              <b className={g.progress_pct < 0 ? 'neg' : ''}>{g.progress_pct > 0 ? '' : ''}{fmtKg(g.progress_pct)}%</b>
              <span>{g.progress_pct < 0 ? 'retrocediste' : 'avanzaste'}</span>
            </div>
            <div className="bar"><span style={{ width: `${Math.max(0, Math.min(100, g.progress_pct))}%` }} /></div>
            <div className="bar time"><span style={{ width: `${g.time_pct}%` }} /></div>
            <p className="muted small">Pasó el {fmtKg(g.time_pct)}% del tiempo · faltan {g.days_left} días ({fmtDate(g.deadline, { day: 'numeric', month: 'short', year: 'numeric' })})</p>
            <div className="goal-numbers">
              <div><span>Inicio</span><b>{fmtKg(g.start_weight)} kg</b></div>
              <div><span>Ahora</span><b>{fmtKg(g.current_weight)} kg</b></div>
              <div><span>Meta</span><b>{fmtKg(g.target_weight)} kg</b></div>
            </div>
            {g.last_change_kg !== null && (
              <p className="small">Último pesaje: <span className={`delta ${g.last_change_pct > 0 ? 'up' : g.last_change_pct < 0 ? 'down' : 'same'}`}>
                {g.last_change_kg > 0 ? '+' : ''}{fmtKg(g.last_change_kg)} kg ({g.last_change_pct > 0 ? '+' : ''}{fmtKg(g.last_change_pct)}%)</span></p>
            )}
            <button className="link" onClick={() => setEditGoal(true)}>Cambiar meta</button>
          </div>

          <form className="card weighin-form" onSubmit={addWeighIn}>
            <h3>{data.weighed_this_week ? 'Ya te pesaste esta semana' : 'Pesaje de esta semana'}</h3>
            <div className="row gap">
              <input inputMode="decimal" placeholder="Tu peso en kg" value={weight}
                onChange={(e) => setWeight(e.target.value.replace(/[^0-9.,]/g, ''))} />
              <button className="btn primary" disabled={!weight}>{data.weighed_this_week ? 'Corregir' : 'Guardar'}</button>
            </div>
          </form>

          <div className="card">
            <h3>Evolución</h3>
            <LineChartCard data={data.weighins} dataKey="weight" reference={g.target_weight} referenceLabel="Meta" />
          </div>
        </>
      )}

      {data.weighins.length > 0 && (
        <>
          <h3>Pesajes</h3>
          <div className="day-list">
            {[...data.weighins].reverse().map((w) => (
              <div key={w.id} className="day-row">
                <span className="day-info"><b>{fmtKg(w.weight)} kg</b><small>{fmtDate(w.date, { weekday: 'short', day: 'numeric', month: 'short' })}</small></span>
                {w.id !== 'tmp' && <button className="icon-btn" onClick={() => remove(w.id)} aria-label="Borrar"><Icon name="trash" size={18} /></button>}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function GoalForm({ goal, onSaved, onCancel }) {
  const { showToast } = useAuth()
  const [start, setStart] = useState(goal ? String(goal.current_weight) : '')
  const [target, setTarget] = useState(goal ? String(goal.target_weight) : '')
  const [deadline, setDeadline] = useState(goal?.deadline || '')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    try {
      onSaved(await put('/goal', {
        start_weight: Number(start.replace(',', '.')),
        target_weight: Number(target.replace(',', '.')),
        deadline,
        start_date: localISO(),
      }))
    } catch (err) {
      showToast({ text: err.status ? err.message : 'Necesitás conexión para guardar la meta' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>{goal ? 'Nueva meta' : 'Poné tu meta'}</h2>
      <p className="muted">Cada semana te pesás y te mostramos cuánto avanzaste (o retrocediste) en porcentaje.</p>
      <label>Peso actual (kg)<input inputMode="decimal" value={start} onChange={(e) => setStart(e.target.value)} required /></label>
      <label>Peso objetivo (kg)<input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} required /></label>
      <label>Fecha límite<input type="date" value={deadline} min={localISO()} onChange={(e) => setDeadline(e.target.value)} required /></label>
      <div className="row gap">
        {onCancel && <button type="button" className="btn ghost" onClick={onCancel}>Cancelar</button>}
        <button className="btn primary grow" disabled={busy}>Guardar meta</button>
      </div>
    </form>
  )
}
