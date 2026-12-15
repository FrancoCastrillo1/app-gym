# Gym Tracker 🏋️

PWA para tu entrenamiento de hipertrofia: rutina semanal de 3, 4 o 5 días, registro de peso/series/reps,
comparación con la vez anterior, sobrecarga progresiva, récords, racha, "¿fuiste?" diario y pesaje semanal con meta.

- **Frontend:** React + Vite, PWA instalable y con modo offline (`src/`)
- **Backend:** Python FastAPI (`backend/`, entrada para Vercel en `api/index.py`)
- **Base de datos:** Supabase (Postgres). Localmente usa SQLite sin configurar nada.
- **Hosting:** Vercel (frontend + API + cron de las 20 hs)

## Correrlo en tu compu (Windows)

Necesitás [Node 20+](https://nodejs.org) y [Python 3.11+](https://www.python.org).

```powershell
cd "C:\Users\Franco\Desktop\app gym"

# Backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt uvicorn
uvicorn backend.main:app --reload --port 8000

# Frontend (en otra terminal)
npm install
npm run dev
```

Abrí http://localhost:5173. Sin `DATABASE_URL`, los datos quedan en `gym.db` (SQLite).

> Para probar la versión "instalada" con offline: `npm run build` y después abrí http://localhost:8000
> (el backend sirve la carpeta `dist/`).

## Subirlo a Supabase + Vercel

1. **Supabase:** creá un proyecto. En *Project Settings → Database → Connection string* copiá la de
   **Transaction pooler** (puerto 6543) con tu contraseña. Las tablas se crean solas la primera vez que
   arranca la API, con RLS activado (nadie puede leerlas desde la API pública de Supabase, solo el backend).
2. **Claves push:** `python scripts/generate_vapid.py` → te da `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY`.
3. **Vercel:** subí la carpeta a un repo de GitHub e importalo en Vercel (detecta Vite solo).
   En *Settings → Environment Variables* cargá todo lo de `.env.example`:
   `DATABASE_URL`, `JWT_SECRET`, `REGISTRATION_CODE`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
   `VAPID_SUBJECT`, `CRON_SECRET`.
4. Deploy. El cron de `vercel.json` llama a `/api/cron/daily` todos los días a las 23:00 UTC (20:00 en Buenos Aires).
   En el plan gratis de Vercel el cron puede salir en cualquier minuto de esa hora (entre 20:00 y 20:59).

## En el celular

- **Android (Chrome):** abrí la URL → menú → *Instalar app*. Las notificaciones traen botones "Sí, fui / No fui".
- **iPhone (Safari, iOS 16.4+):** *Compartir → Agregar a inicio*, abrila desde el ícono y en *Perfil* tocá
  *Activar notificaciones*. En iPhone la notificación no tiene botones: al tocarla te abre la pregunta.

## Cómo funciona

- **Registro:** usuario + contraseña. Si ponés `REGISTRATION_CODE`, tus amigos lo necesitan para crear cuenta
  (así nadie más se registra). Cada uno ve solo lo suyo.
- **Ejercicios:** la rutina se arma por grupos ("press de pecho", "remo"...). Al registrarte elegís tu favorito de
  cada grupo; se marcan los *Recomendados* para hipertrofia y el ranking de *más usados*. En cada entrenamiento podés
  cambiar un ejercicio puntual. Catálogo y plantillas: `backend/seed_hipertrofia.json`.
- **Semana:** al empezar la semana elegís 3, 4 o 5 días y opcionalmente los días exactos. Las rutinas son divididas
  por grupos musculares (máximo 7 ejercicios por día):
  - 3 días: Empuje (pecho, hombro, tríceps) / Tirón (espalda, bíceps, hombro posterior) / Pierna.
  - 4 días: Empuje / Tirón / Pierna / Torso.
  - 5 días (PPLUL): Empuje / Tirón / Pierna A / Torso / Pierna B (isquios y glúteos). Todo 2 veces por semana.
- **Rutinas propias:** en *Perfil → Mis rutinas* cada uno arma la suya: nombre, de 1 a 7 días (cada uno con su nombre)
  y hasta 10 ejercicios por día, elegidos del catálogo con filtro por músculo y buscador. Para cada ejercicio elegís
  series, rango de reps y descanso (vienen sugeridos). Al armar la semana elegís "Recomendadas" o "Mis rutinas".
  La rutina no se puede cambiar en una semana donde ya entrenaste; si la editás, los cambios aplican desde ya.
- **Registro por serie:** anotás peso y reps de cada serie y tocás ✓ al terminarla (se guarda sola). Cada fila
  muestra lo que hiciste esa serie la vez pasada, comparando con la última vez que hiciste **ese ejercicio**,
  aunque haya sido en otra rutina.
- **Sobrecarga progresiva (doble progresión, serie por serie):** en cada serie donde la vez pasada llegaste al tope
  del rango de reps, te sugiere subir el peso (~2,5%, redondeado a 2,5 kg en barra/máquina o 2 kg en mancuernas) y
  volver al mínimo del rango; en las demás, sumar una rep. La sugerencia aparece en gris: si la cumpliste, solo tocás ✓.
- **Récords:** al guardar, si superaste tu mejor peso o tu 1RM estimado (fórmula de Epley) en ese ejercicio, aparece el aviso 🏆.
- **¿Fuiste?:** a las 20 hs, si ese día te tocaba y no registraste nada, llega la notificación. "No" suma un día fallido.
  - Con días exactos: te toca los días que elegiste.
  - Solo con cantidad: te toca cuando las sesiones que te faltan ya no entran en los días que quedan de la semana.
  - Si registrás un entrenamiento ese día, cuenta como "fui" automáticamente.
  - Si no contestaste, al abrir la app te pregunta por los días pendientes.
- **Racha:** semanas seguidas en las que hiciste todas las sesiones que planeaste.
- **Pesaje:** ponés peso actual, meta y fecha límite. Cada pesaje muestra el % de avance (o retroceso) hacia la meta,
  y cuánto tiempo del plazo pasó. El domingo a las 20 hs te recuerda pesarte si no lo hiciste.
- **Offline:** la app abre sin señal, y lo que registrás en el gimnasio se guarda en el teléfono y se sube solo cuando
  vuelve la conexión.
