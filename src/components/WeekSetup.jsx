import { useState } from 'react'
import { Link } from 'react-router-dom'
import { WEEKDAYS, WEEKDAYS_SHORT } from '../api'

// Elegir la rutina de la semana (recomendada de 3/4/5 días o una propia) y, si querés, qué días exactos.
export default function WeekSetup({
  initialCount, initialDays = [], initialRoutineId = null, routines = [], customRoutines = [],
  onSave, onCancel, busy, lockCount,
}) {
  const startCustom = customRoutines.some((r) => r.id === initialRoutineId)
  const [mode, setMode] = useState(startCustom ? 'custom' : 'rec')
  const [recCount, setRecCount] = useState([3, 4, 5].includes(initialCount) ? initialCount : 4)
  const [customId, setCustomId] = useState(startCustom ? initialRoutineId : customRoutines[0]?.id ?? null)
  const [exact, setExact] = useState(initialDays.length > 0)
  const [days, setDays] = useState(initialDays)

  const custom = customRoutines.find((r) => r.id === customId)
  const isCustom = mode === 'custom'
  const count = isCustom ? custom?.dias.length || 0 : recCount
  // Vista previa con el mismo formato para las dos opciones
  const preview = isCustom
    ? custom && { name: custom.name, day_names: custom.dias.map((d) => d.nombre), day_groups: custom.dias.map((d) => d.grupos) }
    : routines.find((r) => r.days === recCount)
  const valid = count > 0 && (!exact || days.length === count)
  // Con entrenamientos ya registrados la rutina queda fija hasta la semana que viene
  const lockedRec = (n) => lockCount && (startCustom || n !== initialCount)
  const lockedCustom = (id) => lockCount && id !== initialRoutineId

  function toggle(d) {
    if (days.includes(d)) setDays(days.filter((x) => x !== d))
    else if (days.length < count) setDays([...days, d].sort())
  }

  const trimDays = (n) => days.length > n && setDays(days.slice(0, n))

  return (
    <div className="card week-setup">
      <h2>¿Qué rutina hacés esta semana?</h2>
      <div className="segmented source-picker">
        <button className={!isCustom ? 'on' : ''} disabled={lockCount && startCustom} onClick={() => { setMode('rec'); trimDays(recCount) }}>Recomendadas</button>
        <button className={isCustom ? 'on' : ''} disabled={lockCount && !startCustom} onClick={() => { setMode('custom'); trimDays(custom?.dias.length || 0) }}>Mis rutinas</button>
      </div>

      {!isCustom ? (
        <div className="count-picker">
          {[3, 4, 5].map((n) => (
            <button key={n} className={recCount === n ? 'on' : ''} onClick={() => { setRecCount(n); trimDays(n) }}
              disabled={lockedRec(n)}>
              <b>{n}</b><span>días</span>
            </button>
          ))}
        </div>
      ) : customRoutines.length ? (
        <div className="custom-list">
          {customRoutines.map((r) => (
            <button key={r.id} className={customId === r.id ? 'on' : ''} disabled={lockedCustom(r.id)}
              onClick={() => { setCustomId(r.id); trimDays(r.dias.length) }}>
              <b>{r.name}</b>
              <small>{r.dias.length} día{r.dias.length > 1 ? 's' : ''}</small>
            </button>
          ))}
          <Link to="/rutinas" className="link small">Crear o editar mis rutinas ›</Link>
        </div>
      ) : (
        <div className="card empty">
          <p>Todavía no armaste ninguna rutina propia.</p>
          <Link to="/rutinas/nueva" className="btn primary">Crear rutina</Link>
        </div>
      )}

      {lockCount && (
        <p className="muted small">Ya entrenaste esta semana: podés cambiar los días, la rutina recién la semana que viene.</p>
      )}
      {preview && (
        <p className="routine-preview">
          <b>{preview.name}</b>
          {preview.description && <span>{preview.description}</span>}
          {preview.day_names.map((n, i) => (
            <span key={i}>{i + 1}. <b>{n}</b>{preview.day_groups?.[i] ? `: ${preview.day_groups[i]}` : ''}</span>
          ))}
        </p>
      )}
      {count > 0 && (
        <>
          <label className="switch">
            <input type="checkbox" checked={exact} onChange={(e) => setExact(e.target.checked)} />
            <span>Elegir días exactos</span>
          </label>
          {exact && (
            <>
              <div className="weekday-picker">
                {WEEKDAYS_SHORT.map((w, i) => (
                  <button key={i} className={days.includes(i) ? 'on' : ''} onClick={() => toggle(i)} title={WEEKDAYS[i]}>
                    {w}
                  </button>
                ))}
              </div>
              <p className="muted small">
                {days.length < count ? `Elegí ${count - days.length} día${count - days.length > 1 ? 's' : ''} más` : 'Listo'}
                {days.length > 0 && preview && ': ' + days.map((d, i) => `${WEEKDAYS[d]} ${preview.day_names[i]}`).join(', ')}
              </p>
            </>
          )}
        </>
      )}
      <div className="row gap">
        {onCancel && <button className="btn ghost" onClick={onCancel}>Cancelar</button>}
        <button className="btn primary grow" disabled={!valid || busy}
          onClick={() => onSave({ days_count: count, exact_days: exact ? days : [], routine_id: isCustom ? customId : null })}>
          Armar mi semana
        </button>
      </div>
    </div>
  )
}
