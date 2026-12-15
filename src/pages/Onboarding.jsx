import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { get, put } from '../api'
import { useAuth } from '../App.jsx'

// Elegir el ejercicio preferido para cada grupo ("slot") de la rutina.
export default function Onboarding({ first = false }) {
  const { setUser, user, showToast } = useAuth()
  const navigate = useNavigate()
  const [catalog, setCatalog] = useState(null)
  const [prefs, setPrefs] = useState({})
  const [step, setStep] = useState(first ? -1 : 0)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    Promise.all([get('/catalog'), get('/prefs')]).then(([c, p]) => {
      setCatalog(c)
      const initial = {}
      for (const s of c.slots) {
        initial[s.slot] = p[s.slot] || (s.options.find((o) => o.recomendado) || s.options[0]).id
      }
      setPrefs(initial)
    })
  }, [])

  const groups = useMemo(() => {
    if (!catalog) return []
    // Agrupamos los slots en pantallas por zona del cuerpo
    const zones = [
      { title: 'Pecho', match: /^PECHO/ },
      { title: 'Espalda', match: /^ESP/ },
      { title: 'Hombros', match: /^HOMBRO/ },
      { title: 'Brazos', match: /^(BIC|TRI)/ },
      { title: 'Piernas', match: /^(CUAD|ISQ|GLUTEO|GEMELO)/ },
      { title: 'Abdomen', match: /^CORE/ },
    ]
    return zones.map((z) => ({ ...z, slots: catalog.slots.filter((s) => z.match.test(s.slot)) }))
  }, [catalog])

  async function save() {
    setBusy(true)
    try {
      await put('/prefs', { prefs })
      setUser({ ...user, onboarded: true })
      showToast({ text: 'Ejercicios guardados' })
      navigate('/')
    } catch (e) {
      showToast({ text: e.message || 'No se pudo guardar' })
    } finally {
      setBusy(false)
    }
  }

  if (!catalog) return <div className="splash"><div className="spinner" /></div>

  if (step === -1) {
    return (
      <div className="page onboarding">
        <header className="hero">
          <h1>¡Bienvenido, {user.username}!</h1>
          <p>Antes de arrancar, elegí tus ejercicios favoritos para cada músculo.</p>
        </header>
        <div className="card">
          <p>Tu rutina se arma por <b>grupos</b> (por ejemplo "press de pecho" o "remo"). Para cada grupo
            elegís el ejercicio que más te guste. Te marcamos:</p>
          <p><span className="badge rec">Recomendado</span> los mejores para ganar masa muscular según la evidencia.</p>
          <p><span className="badge pop">#1 más usado</span> el ranking de los más hechos en el mundo del fitness.</p>
          <p className="muted">Después lo podés cambiar cuando quieras desde Perfil, y en cada entrenamiento podés cambiar un ejercicio puntual.</p>
          <button className="btn primary block" onClick={() => setStep(0)}>Empezar</button>
        </div>
      </div>
    )
  }

  const group = groups[step]
  const last = step === groups.length - 1

  return (
    <div className="page onboarding">
      <header className="topbar">
        {(step > 0 || !first) && (
          <button className="link" onClick={() => (step === 0 ? navigate('/perfil') : setStep(step - 1))}>‹ Atrás</button>
        )}
        <span className="steps">{step + 1} / {groups.length}</span>
      </header>
      <h1 className="page-title">{group.title}</h1>
      {group.slots.map((s) => (
        <section key={s.slot} className="slot">
          <h3>{s.label}</h3>
          <div className="options">
            {s.options.map((o) => (
              <button key={o.id} className={`option ${prefs[s.slot] === o.id ? 'on' : ''}`}
                onClick={() => setPrefs({ ...prefs, [s.slot]: o.id })}>
                <span className="option-name">{o.nombre}</span>
                <span className="option-meta">{o.equipo}</span>
                <span className="option-badges">
                  {o.recomendado && <span className="badge rec">Recomendado</span>}
                  {o.rank_popular_strengthlog && o.rank_popular_strengthlog <= 30 && (
                    <span className="badge pop">#{o.rank_popular_strengthlog} más usado</span>
                  )}
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
      <div className="sticky-actions">
        {last ? (
          <button className="btn primary block" onClick={save} disabled={busy}>{busy ? 'Guardando...' : 'Guardar mis ejercicios'}</button>
        ) : (
          <button className="btn primary block" onClick={() => { setStep(step + 1); window.scrollTo(0, 0) }}>Siguiente</button>
        )}
      </div>
    </div>
  )
}
