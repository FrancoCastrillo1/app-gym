import { get, post } from './api'

function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(b64)
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)))
}

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true

export async function enablePush() {
  if (!pushSupported()) {
    throw new Error(isIOS() && !isStandalone()
      ? 'En iPhone primero agregá la app a la pantalla de inicio (Compartir → Agregar a inicio) y abrila desde ahí.'
      : 'Este navegador no soporta notificaciones.')
  }
  const { vapid_public_key: key } = await get('/config')
  if (!key) throw new Error('El servidor todavía no tiene configuradas las notificaciones (claves VAPID).')
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error('No diste permiso para notificaciones.')
  const reg = await navigator.serviceWorker.ready
  let sub = await reg.pushManager.getSubscription()
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) })
  }
  await post('/push/subscribe', sub.toJSON())
  return true
}

export async function pushStatus() {
  if (!pushSupported() || Notification.permission !== 'granted') return false
  const reg = await navigator.serviceWorker.getRegistration()
  return !!(await reg?.pushManager.getSubscription())
}
