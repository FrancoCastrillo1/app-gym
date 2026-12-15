import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { fmtDate, fmtKg, get, readCache } from '../api'
import LineChartCard from '../components/LineChartCard.jsx'
import { Icon } from '../components/Icon.jsx'

const METRICS = [
  { key: 'weight', label: 'Peso', unit: 'kg' },
  { key: 'e1rm', label: '1RM estimado', unit: 'kg' },
  { key: 'volume', label: 'Volumen', unit: 'kg' },
]
const BW_METRICS = [{ key: 'reps', label: 'Reps', unit: 'reps' }]

export default function Progress() {
  const { exerciseId } = useParams()
  return exerciseId ? <ExerciseDetail id={exerciseId} /> : <ExerciseList />
}

function ExerciseList() {
  const [list, setList] = useState(readCache('/progress/exercises'))
  useEffect(() => {
    get('/progress/exercises').then(setList).catch(() => {})
  }, [])
  const items = Array.isArray(list) ? list : []

  return (
    <div className="page">
      <h1 className="page-title">Progreso</h1>
      <p className="muted">Tu evolución por ejercicio. El 1RM estimado combina peso y reps para comparar semanas.</p>
      {!items.length && <div className="card empty">Cuando registres tu primer entrenamiento vas a ver tu progreso acá.</div>}
      <div className="day-list">
        {items.map((e) => {
          const bw = !e.best_weight // peso corporal: se compara por reps
          const delta = bw
            ? (e.first_reps ? ((e.last_reps - e.first_reps) / e.first_reps) * 100 : 0)
            : (e.first_e1rm ? ((e.last_e1rm - e.first_e1rm) / e.first_e1rm) * 100 : 0)
          return (
            <Link key={e.exercise_id} to={`/progreso/${e.exercise_id}`} className="day-row">
              <span className="day-info">
                <b>{e.name}</b>
                <small>{e.count} registro{e.count > 1 ? 's' : ''} · mejor {bw ? `${e.best_reps} reps` : `${fmtKg(e.best_weight)} kg`} · último {fmtDate(e.last_date)}</small>
              </span>
              {e.count > 1 && (
                <span className={`delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : 'same'}`}>
                  {delta > 0 ? '+' : ''}{delta.toFixed(0)}%
                </span>
              )}
              <span className="chev">›</span>
            </Link>
          )
        })}
      </div>
    </div>
  )
}

function ExerciseDetail({ id }) {
  const navigate = useNavigate()
  const [data, setData] = useState(readCache(`/progress/exercise/${id}`))
  const [metricKey, setMetricKey] = useState(null)
  useEffect(() => {
    get(`/progress/exercise/${id}`).then(setData).catch(() => {})
  }, [id])
  if (!data) return <div className="page"><div className="spinner" /></div>

  const logs = data.logs
  const bestW = Math.max(...logs.map((l) => l.weight), 0)
  const bestE = Math.max(...logs.map((l) => l.e1rm), 0)
  const bestR = Math.max(...logs.map((l) => l.reps), 0)
  const bw = logs.length > 0 && bestW === 0 // peso corporal sin lastre
  const metrics = bw ? BW_METRICS : METRICS
  const metric = metrics.find((m) => m.key === metricKey) || metrics[0]

  return (
    <div className="page">
      <header className="topbar">
        <button className="link" onClick={() => navigate('/progreso')}><Icon name="back" size={18} /> Progreso</button>
      </header>
      <h1 className="page-title">{data.name}</h1>
      <div className="stats">
        {bw ? (
          <div className="stat"><Icon name="trophy" /><b>{bestR}</b><span>reps récord</span></div>
        ) : (
          <>
            <div className="stat"><Icon name="trophy" /><b>{fmtKg(bestW)}</b><span>kg récord</span></div>
            <div className="stat"><Icon name="chart" /><b>{fmtKg(bestE)}</b><span>1RM est. récord</span></div>
          </>
        )}
        <div className="stat"><Icon name="check" /><b>{logs.length}</b><span>registros</span></div>
      </div>
      <div className="card">
        <div className="segmented small">
          {metrics.map((m) => (
            <button key={m.key} className={metric.key === m.key ? 'on' : ''} onClick={() => setMetricKey(m.key)}>{m.label}</button>
          ))}
        </div>
        <LineChartCard data={logs} dataKey={metric.key} unit={metric.unit} />
      </div>
      <h3>Historial</h3>
      <table className="table">
        <thead><tr><th>Fecha</th><th>Mejor</th><th>Series</th><th>vs. anterior</th></tr></thead>
        <tbody>
          {[...logs].reverse().map((l, i, arr) => {
            const prev = arr[i + 1]
            const diff = prev ? (bw ? l.reps - prev.reps : l.e1rm - prev.e1rm) : null
            return (
              <tr key={i}>
                <td>{fmtDate(l.date)}</td>
                <td><b>{bw ? 'corporal' : `${fmtKg(l.weight)} kg`}</b>{(bw ? l.reps === bestR : l.weight === bestW) && <span title="Récord"> 🏆</span>}</td>
                <td className="small">{l.series ? l.series.map((s) => (s.weight > 0 ? `${fmtKg(s.weight)}×${s.reps}` : s.reps)).join(' · ') : `${l.sets} × ${l.reps}`}</td>
                <td>{diff === null ? '-' : <span className={`delta ${diff > 0 ? 'up' : diff < 0 ? 'down' : 'same'}`}>{diff > 0 ? '+' : ''}{fmtKg(Math.round(diff * 10) / 10)}</span>}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
