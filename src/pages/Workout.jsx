import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { announcePRs, fmtDate, fmtKg, get, localISO, postOrQueue, readCache, uuid, writeCache } from '../api'
import { useAuth } from '../App.jsx'
import { Icon } from '../components/Icon.jsx'

const restText = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min` : `${s} s`)

export default function Workout() {
  const { dayIndex } = useParams()
  const navigate = useNavigate()
  const { showToast } = useAuth()
  const today = localISO()
  const weekPath = `/week?date=${today}`
  const [week, setWeek] = useState(readCache(weekPath))
  const [catalog, setCatalog] = useState(readCache('/catalog'))
  const offlineWarned = useRef(false)
  // Las tarjetas arrancan con la copia guardada en el teléfono; cuando llegan los datos
  // del servidor se vuelven a armar (cambia la key) para mostrar "Última vez" y sugerencias.
  const [loadedAt, setLoadedAt] = useState(0)

  useEffect(() => {
    get(weekPath).then((w) => {
      setWeek(w)
      setLoadedAt(Date.now())
    }).catch(() => {})
    get('/catalog').then(setCatalog).catch(() => {})
  }, [weekPath])

  if (!week?.days) return <div className="page"><div className="spinner" /></div>
  const day = week.days[Number(dayIndex)]
  if (!day) return <div className="page"><p>Ese día no existe.</p><Link to="/">Volver</Link></div>

  const logDate = day.done_date || today
  const doneCount = day.items.filter((i) => i.logged).length

  function onSaved(itemIndex, logged, res) {
    setWeek((prev) => {
      const next = structuredClone(prev)
      const d = next.days[Number(dayIndex)]
      d.items[itemIndex].logged = logged
      if (logged) {
        d.items[itemIndex].exercise_id = logged.exercise_id
        d.items[itemIndex].exercise_name = logged.exercise_name
      }
      const wasDone = d.done
      d.done = d.items.some((i) => i.logged)
      d.complete = d.items.every((i) => i.logged)
      if (d.done && !wasDone) {
        d.done_date = logDate
        next.sessions_done = (next.sessions_done || 0) + 1
      }
      writeCache(weekPath, next)
      return next
    })
    if (res?.queued && !offlineWarned.current) {
      offlineWarned.current = true
      showToast({ text: 'Guardado sin conexión. Se sube cuando vuelva la señal.' })
    }
  }

  return (
    <div className="page workout">
      <header className="topbar">
        <button className="link" onClick={() => navigate('/')}><Icon name="back" size={18} /> Hoy</button>
        <span className="steps">{doneCount}/{day.items.length}</span>
      </header>
      <h1 className="page-title">{day.name}</h1>
      <p className="muted">
        {day.done_date ? `Entrenamiento del ${fmtDate(day.done_date, { weekday: 'long', day: 'numeric' })}` : 'Anotá peso y reps de cada serie.'}
      </p>
      <div className="progress-line"><span style={{ width: `${(doneCount / day.items.length) * 100}%` }} /></div>

      {day.items.map((item) => (
        <ExerciseCard
          key={`${item.item_index}-${loadedAt}`}
          item={item}
          dayIndex={Number(dayIndex)}
          logDate={logDate}
          catalog={catalog}
          onSaved={onSaved}
        />
      ))}

      <button className="btn primary block finish" onClick={() => {
        showToast({ text: doneCount ? '¡Entrenamiento guardado! 💪' : 'Volvé cuando quieras.' })
        navigate('/')
      }}>
        Terminar
      </button>
    </div>
  )
}

const isBodyweight = (equipo) => /peso corporal/i.test(equipo || '')
const setText = (s) => (Number(s.weight) > 0 ? `${fmtKg(s.weight)}×${s.reps}` : `${s.reps} reps`)
const num = (v) => (v === '' || v === null || v === undefined ? null : Number(String(v).replace(',', '.')))

function summarize(series) {
  const top = Math.max(...series.map((s) => s.weight))
  const reps = Math.max(...series.filter((s) => s.weight === top).map((s) => s.reps))
  return { weight: top, reps, sets: series.length }
}

function initialRows(item) {
  const rows = (item.logged?.series || []).map((s) => ({ weight: String(s.weight), reps: String(s.reps), done: true }))
  while (rows.length < item.series) rows.push({ weight: '', reps: '', done: false })
  return rows
}

function ExerciseCard({ item, dayIndex, logDate, catalog, onSaved }) {
  const { showToast } = useAuth()
  const [rows, setRows] = useState(() => initialRows(item))
  const [exId, setExId] = useState(item.exercise_id)
  const [last, setLast] = useState(item.last)
  const [swapping, setSwapping] = useState(false)
  const [open, setOpen] = useState(!item.logged || item.logged.series.length < item.series)
  const logId = useRef(item.logged?.id || uuid())
  const saved = useRef(!!item.logged)
  const queue = useRef(Promise.resolve())
  const lastPr = useRef('')

  const options = catalog?.slots.find((s) => s.slot === item.slot)?.options || []
  const current = options.find((o) => o.id === exId)
  const exName = current?.nombre || item.exercise_name
  const equipo = current?.equipo || item.equipo
  const bodyweight = isBodyweight(equipo)
  const suggestion = exId === item.exercise_id ? item.suggestion : null
  const prevSets = last?.series || []

  // Lo que se propone en cada serie (se ve en gris): la sugerencia o lo de la vez pasada.
  // Si no hay historial, repite la serie anterior de hoy.
  const target = (i) => {
    const t = suggestion?.sets?.[i] || prevSets[i] || prevSets.at(-1)
    if (t) return t
    const before = rows.slice(0, i).reverse().find((r) => r.done)
    if (before) return { weight: num(before.weight), reps: num(before.reps) }
    return bodyweight ? { weight: 0, reps: null } : null
  }

  // Guarda todas las series marcadas. Va en fila para que no se pisen dos guardados seguidos.
  function persist(nextRows, exerciseId = exId) {
    const series = nextRows.filter((r) => r.done).map((r) => ({ weight: num(r.weight), reps: num(r.reps) }))
    if (!series.length && !saved.current) return
    const log = { id: logId.current, date: logDate, day_index: dayIndex, item_index: item.item_index,
      slot: item.slot, exercise_id: exerciseId, series }
    const name = options.find((o) => o.id === exerciseId)?.nombre || exName
    queue.current = queue.current.then(async () => {
      try {
        const res = await postOrQueue('/logs', { logs: [log] })
        saved.current = series.length > 0
        onSaved(item.item_index, series.length
          ? { id: log.id, date: logDate, exercise_id: exerciseId, exercise_name: name, series, ...summarize(series) }
          : null, res)
        const r = res?.results?.[0]
        const key = r?.prs?.length ? `${r.weight}-${r.reps}-${r.prs.join()}` : ''
        if (key && key !== lastPr.current) {
          lastPr.current = key
          announcePRs(res)
        }
      } catch (e) {
        alertError(e)
      }
    })
  }

  function toggle(i) {
    const row = rows[i]
    let next
    if (row.done) {
      next = rows.map((r, j) => (j === i ? { ...r, done: false } : r))
    } else {
      const t = target(i)
      const weight = row.weight !== '' ? row.weight : t?.weight ?? ''
      const reps = row.reps !== '' ? row.reps : t?.reps ?? ''
      if (weight === '' || reps === '' || Number.isNaN(num(weight)) || !(num(reps) >= 1)) {
        showToast({ text: 'Anotá el peso y las reps de la serie' })
        return
      }
      next = rows.map((r, j) => (j === i ? { weight: String(weight), reps: String(reps), done: true } : r))
    }
    setRows(next)
    persist(next)
  }

  function edit(i, field, value) {
    setRows(rows.map((r, j) => (j === i ? { ...r, [field]: value.replace(/[^0-9.,]/g, '') } : r)))
  }

  function addRow() {
    const lastRow = rows.at(-1)
    setRows([...rows, { weight: lastRow?.done ? lastRow.weight : '', reps: '', done: false }])
  }

  function removeRow() {
    const next = rows.slice(0, -1)
    setRows(next)
    if (rows.at(-1).done) persist(next)
  }

  async function swap(newId) {
    setSwapping(false)
    setExId(newId)
    if (rows.some((r) => r.done)) persist(rows, newId)
    if (newId === item.exercise_id) {
      setLast(item.last)
      return
    }
    try {
      const h = await get(`/progress/exercise/${newId}`)
      setLast(h.logs.filter((x) => x.date !== logDate).at(-1) || null)
    } catch {
      setLast(null)
    }
  }

  const doneRows = rows.filter((r) => r.done)
  const logged = item.logged
  const cmp = logged && last ? compare(logged, last) : null

  return (
    <div className={`card exercise ${logged ? 'logged' : ''}`}>
      <div className="exercise-head" onClick={() => logged && setOpen(!open)}>
        <div>
          <p className="eyebrow">{item.slot_label}</p>
          <h3>{exName}</h3>
          <p className="muted small">
            {item.series} × {item.reps_min}–{item.reps_max} reps · descanso {restText(item.descanso_seg)}
          </p>
        </div>
        {logged && (
          <span className={`done-pill ${doneRows.length < item.series ? 'partial' : ''}`}>
            {doneRows.length >= item.series ? <Icon name="check" size={16} /> : `${doneRows.length}/${item.series}`}
          </span>
        )}
      </div>

      {last ? (
        <p className="last-time">
          Última vez ({fmtDate(last.date)}): <b>{prevSets.map(setText).join(' · ')}</b>
        </p>
      ) : !logged && (
        <p className="last-time muted">
          {bodyweight
            ? 'Primera vez con este ejercicio. Si usás lastre, anotá cuántos kg; si no, dejá 0.'
            : 'Primera vez con este ejercicio. Elegí un peso con el que llegues al rango de reps.'}
        </p>
      )}

      {logged && !open && (
        <p className="logged-summary">
          Hoy: <b>{logged.series.map(setText).join(' · ')}</b>
          {cmp && <span className={`delta ${cmp.cls}`}>{cmp.text}</span>}
        </p>
      )}

      {open && (
        <>
          {suggestion && !logged && (
            <p className="suggestion"><Icon name="trophy" size={16} /> {suggestion.text}</p>
          )}
          <div className="sets">
            <div className="set-row head">
              <span>Serie</span><span>Anterior</span><span>{bodyweight ? 'Lastre' : 'Kg'}</span><span>Reps</span><span />
            </div>
            {rows.map((r, i) => {
              const t = target(i)
              return (
                <div key={i} className={`set-row ${r.done ? 'done' : ''}`}>
                  <span className="set-n">{i + 1}</span>
                  <span className="set-prev">{prevSets[i] ? setText(prevSets[i]) : '-'}</span>
                  <input inputMode="decimal" aria-label={`Peso serie ${i + 1}`} value={r.weight}
                    placeholder={t?.weight !== undefined && t?.weight !== null ? fmtKg(t.weight) : 'kg'}
                    onChange={(e) => edit(i, 'weight', e.target.value)} onBlur={() => r.done && persist(rows)} />
                  <input inputMode="numeric" aria-label={`Reps serie ${i + 1}`} value={r.reps}
                    placeholder={t?.reps ? String(t.reps) : `${item.reps_min}-${item.reps_max}`}
                    onChange={(e) => edit(i, 'reps', e.target.value)} onBlur={() => r.done && persist(rows)} />
                  <button type="button" className="set-check" onClick={() => toggle(i)}
                    aria-label={r.done ? `Desmarcar serie ${i + 1}` : `Marcar serie ${i + 1} como hecha`}>
                    <Icon name="check" size={18} />
                  </button>
                </div>
              )
            })}
          </div>
          <p className="muted tiny">Tocá ✓ al terminar cada serie: se guarda sola. Lo gris es lo sugerido; si lo hiciste igual, solo tocá ✓.</p>
          <div className="set-actions">
            <button className="btn ghost" onClick={addRow}><Icon name="plus" size={16} /> Serie</button>
            {rows.length > 1 && <button className="btn ghost" onClick={removeRow}><Icon name="minus" size={16} /> Quitar</button>}
            {options.length > 1 && (
              <button className="btn ghost" onClick={() => setSwapping(!swapping)}><Icon name="swap" size={16} /> Cambiar</button>
            )}
          </div>
          {swapping && (
            <div className="swap-list">
              {options.map((o) => (
                <button key={o.id} className={o.id === exId ? 'on' : ''} onClick={() => swap(o.id)}>
                  {o.nombre} <small>{o.equipo}</small>
                  {o.recomendado && <span className="badge rec">Rec.</span>}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function compare(now, last) {
  if (now.weight > last.weight) return { cls: 'up', text: `+${fmtKg(now.weight - last.weight)} kg` }
  if (now.weight < last.weight) return { cls: 'down', text: `${fmtKg(now.weight - last.weight)} kg` }
  if (now.reps > last.reps) return { cls: 'up', text: `+${now.reps - last.reps} reps` }
  if (now.reps < last.reps) return { cls: 'down', text: `${now.reps - last.reps} reps` }
  return { cls: 'same', text: 'igual' }
}

function alertError(e) {
  window.dispatchEvent(new CustomEvent('app-error', { detail: e.message }))
}
