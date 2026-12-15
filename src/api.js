// Cliente de la API con soporte offline.
// - Las lecturas (GET) se guardan en localStorage y, sin conexión, se usa la última copia.
// - Las escrituras de registros, "¿fuiste?" y pesajes se encolan si no hay red y se
//   sincronizan solas cuando vuelve la conexión.

const TOKEN_KEY = 'gym_token'
const OUTBOX_KEY = 'gym_outbox'
const CACHE_PREFIX = 'gym_cache:'

export const getToken = () => localStorage.getItem(TOKEN_KEY)
export const setToken = (t) => localStorage.setItem(TOKEN_KEY, t)

export function logout() {
  Object.keys(localStorage)
    .filter((k) => k.startsWith(CACHE_PREFIX) || k === TOKEN_KEY || k === OUTBOX_KEY)
    .forEach((k) => localStorage.removeItem(k))
  window.location.href = '/'
}

export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

async function raw(method, path, body) {
  const headers = { 'Content-Type': 'application/json' }
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (res.status === 401 && token && !path.startsWith('/auth')) {
    logout()
  }
  if (!res.ok) {
    let msg = 'Algo salió mal'
    try {
      const data = await res.json()
      msg = typeof data.detail === 'string' ? data.detail : msg
    } catch {
      /* sin cuerpo */
    }
    throw new ApiError(res.status, msg)
  }
  return res.json()
}

const isNetworkError = (e) => !(e instanceof ApiError)

export function readCache(path) {
  try {
    return JSON.parse(localStorage.getItem(CACHE_PREFIX + path))
  } catch {
    return null
  }
}

export function writeCache(path, data) {
  try {
    localStorage.setItem(CACHE_PREFIX + path, JSON.stringify(data))
  } catch {
    /* lleno */
  }
}

export async function get(path) {
  try {
    const data = await raw('GET', path)
    writeCache(path, data)
    return data
  } catch (e) {
    const cached = readCache(path)
    if (isNetworkError(e) && cached) return Array.isArray(cached) ? cached : { ...cached, _offline: true }
    throw e
  }
}

export const post = (path, body) => raw('POST', path, body)
export const put = (path, body) => raw('PUT', path, body)
export const del = (path) => raw('DELETE', path)

// ------------------------------------------------------------- cola offline

function readOutbox() {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY)) || []
  } catch {
    return []
  }
}

function writeOutbox(items) {
  localStorage.setItem(OUTBOX_KEY, JSON.stringify(items))
  window.dispatchEvent(new CustomEvent('outbox-change', { detail: items.length }))
}

export const pendingCount = () => readOutbox().length

/** Envía ahora o, si no hay red, encola. Devuelve la respuesta o {queued:true}. */
export async function postOrQueue(path, body) {
  try {
    return await post(path, body)
  } catch (e) {
    if (!isNetworkError(e)) throw e
    writeOutbox([...readOutbox(), { path, body, at: Date.now() }])
    return { queued: true }
  }
}

let flushing = false
export async function flushOutbox() {
  if (flushing || !getToken()) return
  flushing = true
  try {
    let items = readOutbox()
    while (items.length) {
      const [first, ...rest] = items
      try {
        const res = await post(first.path, first.body)
        if (first.path === '/logs') announcePRs(res)
      } catch (e) {
        if (isNetworkError(e)) break // sigue sin red
        // error del servidor (dato inválido): lo descartamos para no trabar la cola
        console.warn('Descartado de la cola', first, e)
      }
      items = rest
      writeOutbox(items)
    }
  } finally {
    flushing = false
  }
}

export function announcePRs(res) {
  for (const r of res?.results || []) {
    if (r.prs?.length) {
      window.dispatchEvent(new CustomEvent('new-pr', { detail: r }))
    }
  }
}

window.addEventListener('online', flushOutbox)
setInterval(flushOutbox, 30000)

// ------------------------------------------------------------- utilidades

export const uuid = () =>
  crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`

export function localISO(d = new Date()) {
  const off = d.getTimezoneOffset()
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10)
}

export const WEEKDAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
export const WEEKDAYS_SHORT = ['L', 'M', 'X', 'J', 'V', 'S', 'D']

export function fmtKg(n) {
  if (n === null || n === undefined) return '-'
  return Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 })
}

export function fmtDate(iso, opts = { day: 'numeric', month: 'short' }) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('es-AR', opts)
}

export function weekdayOf(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  return (new Date(y, m - 1, d).getDay() + 6) % 7 // 0 = lunes
}
