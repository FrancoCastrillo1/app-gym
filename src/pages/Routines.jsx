import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { del, get, post, put, readCache } from '../api'
import { useAuth } from '../App.jsx'
import { Icon } from '../components/Icon.jsx'

const MAX_EXERCISES = 10
const MAX_DAYS = 7
const RESTS = [45, 60, 90, 120, 150, 180, 240]
const restLabel = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} s`)

// ------------------------------------------------------------------ lista

export function RoutineList() {
  const navigate = useNavigate()
  const [list, setList] = useState(readCache('/routines'))
  useEffect(() => {
    get('/routines').then(setList).catch(() => {})
  }, [])
  const items = Array.isArray(list) ? list : []

  return (
    <div className="page">
      <header className="topbar">
        <button className="link" onClick={() => navigate('/perfil')}><Icon name="back" size={18} /> Perfil</button>
      </header>
      <h1 className="page-title">Mis rutinas</h1>
      <p className="muted">Armá tu propia rutina: ponele nombre, elegí los días y los ejercicios. Después la elegís al armar la semana.</p>
      {!items.length && <div className="card empty">Todavía no creaste ninguna rutina.</div>}
      <div className="day-list">
        {items.map((r) => (
          <Link key={r.id} to={`/rutinas/${r.id}`} className="day-row">
            <span className="day-info">
              <b>{r.name}</b>
              <small>{r.dias.length} día{r.dias.length > 1 ? 's' : ''} · {r.dias.map((d) => d.nombre).join(' · ')}</small>
            </span>
            <span className="chev">›</span>
          </Link>
        ))}
      </div>
      <Link to="/rutinas/nueva" className="btn primary block" style={{ marginTop: 16 }}>
        <Icon name="plus" size={18} /> Crear rutina
      </Link>
    </div>
  )
}

// ------------------------------------------------------------------ editor

function useCatalog() {
  const [catalog, setCatalog] = useState(readCache('/catalog'))
  useEffect(() => {
    get('/catalog').then(setCatalog).catch(() => {})
  }, [])
  // Lista plana de ejercicios con su grupo y los valores por defecto de su slot
  const exercises = useMemo(() => (catalog?.slots || []).flatMap((s) =>
    s.options.map((o) => ({ ...o, slotLabel: s.label, grupo: s.group, defaults: s.defaults }))), [catalog])
  return { groups: catalog?.muscle_groups || [], exercises }
}

const newDay = (n) => ({ nombre: `Día ${n}`, items: [] })

export function RoutineEditor() {
  const { id } = useParams()
  const isNew = !id
  const navigate = useNavigate()
  const { showToast } = useAuth()
  const { groups, exercises } = useCatalog()
  const [name, setName] = useState('')
  const [dias, setDias] = useState(isNew ? [newDay(1)] : null)
  const [picker, setPicker] = useState(null) // índice del día al que se agregan ejercicios
  const [busy, setBusy] = useState(false)
  const editorScroll = useRef(0)

  // El selector abre arriba de todo; al cerrarlo volvés a donde estabas en el editor.
  function openPicker(di) {
    editorScroll.current = window.scrollY
    setPicker(di)
    window.scrollTo(0, 0)
  }
  function closePicker() {
    setPicker(null)
    requestAnimationFrame(() => window.scrollTo(0, editorScroll.current))
  }

  useEffect(() => {
    if (isNew) return
    get('/routines').then((list) => {
      const r = list.find((x) => String(x.id) === id)
      if (!r) return navigate('/rutinas', { replace: true })
      setName(r.name)
      setDias(r.dias.map((d) => ({ nombre: d.nombre, items: d.items })))
    }).catch(() => showToast({ text: 'Necesitás conexión para editar rutinas' }))
  }, [id, isNew, navigate, showToast])

  if (!dias) return <div className="page"><div className="spinner" /></div>

  const updateDay = (i, fn) => setDias(dias.map((d, j) => (j === i ? fn(d) : d)))
  const updateItem = (di, ii, patch) =>
    updateDay(di, (d) => ({ ...d, items: d.items.map((it, j) => (j === ii ? { ...it, ...patch } : it)) }))
  const moveItem = (di, ii, delta) => updateDay(di, (d) => {
    const items = [...d.items]
    const to = ii + delta
    if (to < 0 || to >= items.length) return d
    ;[items[ii], items[to]] = [items[to], items[ii]]
    return { ...d, items }
  })
  const removeItem = (di, ii) => updateDay(di, (d) => ({ ...d, items: d.items.filter((_, j) => j !== ii) }))

  function toggleExercise(di, ex) {
    updateDay(di, (d) => {
      if (d.items.some((it) => it.exercise_id === ex.id)) {
        return { ...d, items: d.items.filter((it) => it.exercise_id !== ex.id) }
      }
      if (d.items.length >= MAX_EXERCISES) {
        showToast({ text: `Máximo ${MAX_EXERCISES} ejercicios por día` })
        return d
      }
      return { ...d, items: [...d.items, { exercise_id: ex.id, exercise_name: ex.nombre, equipo: ex.equipo, grupo: ex.grupo, ...ex.defaults }] }
    })
  }

  const problem = !name.trim() ? 'Ponele un nombre a la rutina'
    : dias.find((d) => !d.items.length) ? `"${dias.find((d) => !d.items.length).nombre}" no tiene ejercicios`
      : dias.find((d) => !d.nombre.trim()) ? 'Cada día necesita un nombre'
        : null

  async function save() {
    if (problem) return showToast({ text: problem })
    setBusy(true)
    const body = {
      name: name.trim(),
      dias: dias.map((d) => ({
        nombre: d.nombre.trim(),
        items: d.items.map(({ exercise_id, series, reps_min, reps_max, descanso_seg }) => ({
          exercise_id, series: Number(series), reps_min: Number(reps_min), reps_max: Number(reps_max), descanso_seg: Number(descanso_seg),
        })),
      })),
    }
    try {
      await (isNew ? post('/routines', body) : put(`/routines/${id}`, body))
      await get('/routines').catch(() => {}) // refresca la copia guardada
      showToast({ text: isNew ? 'Rutina creada. Elegila al armar tu semana.' : 'Rutina guardada' })
      navigate('/rutinas')
    } catch (e) {
      showToast({ text: e.status ? e.message : 'Necesitás conexión para guardar la rutina' })
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!window.confirm(`¿Borrar la rutina "${name}"? Tus entrenamientos registrados no se borran.`)) return
    try {
      await del(`/routines/${id}`)
      showToast({ text: 'Rutina borrada' })
      navigate('/rutinas')
    } catch {
      showToast({ text: 'Necesitás conexión para borrar' })
    }
  }

  if (picker !== null) {
    return (
      <ExercisePicker
        day={dias[picker]}
        groups={groups}
        exercises={exercises}
        onToggle={(ex) => toggleExercise(picker, ex)}
        onClose={closePicker}
      />
    )
  }

  return (
    <div className="page routine-editor">
      <header className="topbar">
        <button className="link" onClick={() => navigate('/rutinas')}><Icon name="back" size={18} /> Mis rutinas</button>
        {!isNew && <button className="icon-btn" onClick={remove} aria-label="Borrar rutina"><Icon name="trash" size={20} /></button>}
      </header>
      <h1 className="page-title">{isNew ? 'Nueva rutina' : 'Editar rutina'}</h1>
      <label>Nombre de la rutina
        <input value={name} maxLength={40} placeholder="Ej: Mi rutina de verano" onChange={(e) => setName(e.target.value)} />
      </label>

      {dias.map((d, di) => (
        <div key={di} className="card routine-day">
          <div className="routine-day-head">
            <span className="day-check">{di + 1}</span>
            <input className="day-name" value={d.nombre} maxLength={40} aria-label={`Nombre del día ${di + 1}`}
              onChange={(e) => updateDay(di, (x) => ({ ...x, nombre: e.target.value }))} />
            {dias.length > 1 && (
              <button className="icon-btn" aria-label={`Quitar día ${di + 1}`}
                onClick={() => setDias(dias.filter((_, j) => j !== di)
                  // los días con nombre por defecto ("Día 3") se renumeran
                  .map((x, j) => (/^Día \d+$/.test(x.nombre) ? { ...x, nombre: `Día ${j + 1}` } : x)))}><Icon name="trash" size={18} /></button>
            )}
          </div>
          {d.items.length > 0 && (
            <p className="muted small">{[...new Set(d.items.map((it) => it.grupo))].join(' · ')} · {d.items.length} ejercicio{d.items.length > 1 ? 's' : ''}</p>
          )}
          {d.items.map((it, ii) => (
            <div key={it.exercise_id} className="routine-item">
              <div className="routine-item-head">
                <div>
                  <b>{it.exercise_name}</b>
                  <small>{it.grupo} · {it.equipo}</small>
                </div>
                <div className="routine-item-tools">
                  <button className="icon-btn" disabled={ii === 0} onClick={() => moveItem(di, ii, -1)} aria-label="Subir"><Icon name="up" size={18} /></button>
                  <button className="icon-btn" disabled={ii === d.items.length - 1} onClick={() => moveItem(di, ii, 1)} aria-label="Bajar"><Icon name="down" size={18} /></button>
                  <button className="icon-btn" onClick={() => removeItem(di, ii)} aria-label="Quitar ejercicio"><Icon name="x" size={18} /></button>
                </div>
              </div>
              <div className="routine-item-params">
                <label>Series
                  <NumberInput value={it.series} min={1} max={10} onChange={(v) => updateItem(di, ii, { series: v })} />
                </label>
                <label>Reps
                  <span className="reps-range">
                    <NumberInput value={it.reps_min} min={1} max={50} onChange={(v) => updateItem(di, ii, { reps_min: v })} />
                    <span>a</span>
                    <NumberInput value={it.reps_max} min={1} max={50} onChange={(v) => updateItem(di, ii, { reps_max: v })} />
                  </span>
                </label>
                <label>Descanso
                  <select value={it.descanso_seg} onChange={(e) => updateItem(di, ii, { descanso_seg: Number(e.target.value) })}>
                    {[...new Set([...RESTS, it.descanso_seg])].sort((a, b) => a - b).map((s) => <option key={s} value={s}>{restLabel(s)}</option>)}
                  </select>
                </label>
              </div>
              {Number(it.reps_min) > Number(it.reps_max) && <p className="error small">El mínimo de reps es mayor que el máximo</p>}
            </div>
          ))}
          <button className="btn ghost block" disabled={d.items.length >= MAX_EXERCISES} onClick={() => openPicker(di)}>
            <Icon name="plus" size={16} /> {d.items.length ? 'Agregar o quitar ejercicios' : 'Agregar ejercicios'}
          </button>
        </div>
      ))}

      {dias.length < MAX_DAYS && (
        <button className="btn ghost block" onClick={() => setDias([...dias, newDay(dias.length + 1)])}>
          <Icon name="plus" size={16} /> Agregar día
        </button>
      )}

      <div className="sticky-actions">
        <button className="btn primary block" onClick={save} disabled={busy}>
          {busy ? 'Guardando...' : isNew ? 'Crear rutina' : 'Guardar cambios'}
        </button>
      </div>
    </div>
  )
}

function NumberInput({ value, min, max, onChange }) {
  return (
    <input className="num" inputMode="numeric" value={value}
      onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, ''))}
      onBlur={() => {
        const n = Number(value)
        onChange(Number.isNaN(n) || value === '' ? min : Math.min(max, Math.max(min, n)))
      }} />
  )
}

// ------------------------------------------------------------------ selector de ejercicios

function ExercisePicker({ day, groups, exercises, onToggle, onClose }) {
  const [group, setGroup] = useState(null)
  const [q, setQ] = useState('')
  const chosen = new Set(day.items.map((it) => it.exercise_id))
  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

  const list = exercises.filter((e) =>
    // El filtro también muestra ejercicios que trabajan ese músculo aunque sean de otro grupo (ej. fondos → tríceps)
    (!group || e.grupo === group || norm(e.musculo_principal || '').includes(norm(group))) &&
    (!q.trim() || norm(`${e.nombre} ${e.musculo_principal} ${e.equipo}`).includes(norm(q.trim()))))

  // Agrupados por slot ("Pecho (press plano)", "Pecho superior"...)
  const sections = []
  for (const e of list) {
    const last = sections.at(-1)
    if (last?.label === e.slotLabel) last.items.push(e)
    else sections.push({ label: e.slotLabel, items: [e] })
  }

  return (
    <div className="page picker">
      <header className="topbar">
        <button className="link" onClick={onClose}><Icon name="back" size={18} /> {day.nombre}</button>
        <span className="steps">{day.items.length}/{MAX_EXERCISES}</span>
      </header>
      <h1 className="page-title">Elegí ejercicios</h1>
      <div className="search">
        <Icon name="search" size={18} />
        <input placeholder="Buscar ejercicio" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="chips">
        <button className={!group ? 'on' : ''} onClick={() => setGroup(null)}>Todos</button>
        {groups.map((g) => (
          <button key={g} className={group === g ? 'on' : ''} onClick={() => setGroup(group === g ? null : g)}>{g}</button>
        ))}
      </div>
      {!list.length && <div className="card empty">No hay ejercicios con ese filtro.</div>}
      {sections.map((s) => (
        <section key={s.label} className="slot">
          <h3>{s.label}</h3>
          <div className="options">
            {s.items.map((o) => (
              <button key={o.id} className={`option ${chosen.has(o.id) ? 'on' : ''}`} onClick={() => onToggle(o)}>
                <span className="option-name">{o.nombre}</span>
                <span className="option-meta">{o.equipo} · {o.musculo_principal}</span>
                <span className="option-badges">
                  {chosen.has(o.id) && <span className="badge rec"><Icon name="check" size={12} /> Agregado</span>}
                  {!chosen.has(o.id) && o.recomendado && <span className="badge pop">Recomendado</span>}
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
      <div className="sticky-actions">
        <button className="btn primary block" onClick={onClose}>
          Listo{day.items.length ? ` · ${day.items.length} ejercicio${day.items.length > 1 ? 's' : ''}` : ''}
        </button>
      </div>
    </div>
  )
}
