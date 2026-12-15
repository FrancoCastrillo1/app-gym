"""API del gimnasio (FastAPI). Todas las rutas cuelgan de /api."""
import json
import os
import re
import datetime as dt
from datetime import timedelta

from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import inspect, select, text
from sqlalchemy.orm import Session

from . import push, training as T
from .auth import create_token, current_user, hash_password, verify_password
from .db import IS_SQLITE, Base, engine, get_db
from .models import Checkin, CustomRoutine, ExerciseLog, Goal, PushSub, SlotPref, User, Week, WeighIn

REGISTRATION_CODE = os.environ.get("REGISTRATION_CODE", "").strip()
CRON_SECRET = os.environ.get("CRON_SECRET", "").strip()
MAX_EXERCISES_PER_DAY = 10


def init_db() -> None:
    Base.metadata.create_all(engine)
    # Migraciones simples: columnas agregadas después de crear las tablas.
    migrations = [
        ("exercise_logs", "detail", "varchar(800) default ''"),
        ("weeks", "routine_id", "integer"),
    ]
    for table, column, ddl in migrations:
        if column not in {c["name"] for c in inspect(engine).get_columns(table)}:
            with engine.begin() as conn:
                conn.execute(text(f"alter table {table} add column {column} {ddl}"))
    if not IS_SQLITE:
        # Supabase expone el esquema public por su API REST. Activamos RLS sin
        # políticas: así solo este backend (usuario postgres) puede leer o escribir.
        with engine.begin() as conn:
            for table in Base.metadata.tables:
                conn.execute(text(f'alter table public."{table}" enable row level security'))


init_db()

app = FastAPI(title="Gym PWA")
api = APIRouter(prefix="/api")


# ------------------------------------------------------------------ auth


class Credentials(BaseModel):
    username: str
    password: str
    code: str | None = None


def _clean_username(u: str) -> str:
    u = u.strip().lower()
    if not re.fullmatch(r"[a-z0-9_.]{3,30}", u):
        raise HTTPException(400, "El usuario tiene que tener 3 a 30 letras, números, punto o guion bajo")
    return u


def _user_out(u: User) -> dict:
    return {"id": u.id, "username": u.username, "onboarded": u.onboarded}


@api.get("/health")
def health():
    return {"ok": True}


@api.get("/config")
def config():
    return {"registration_code_required": bool(REGISTRATION_CODE),
            "vapid_public_key": push.VAPID_PUBLIC_KEY or None}


@api.post("/auth/register")
def register(body: Credentials, db: Session = Depends(get_db)):
    if REGISTRATION_CODE and (body.code or "").strip() != REGISTRATION_CODE:
        raise HTTPException(403, "Código de invitación incorrecto")
    username = _clean_username(body.username)
    if len(body.password) < 6:
        raise HTTPException(400, "La contraseña tiene que tener al menos 6 caracteres")
    if db.execute(select(User).where(User.username == username)).scalar_one_or_none():
        raise HTTPException(409, "Ese usuario ya existe")
    user = User(username=username, password_hash=hash_password(body.password))
    db.add(user)
    db.commit()
    return {"token": create_token(user.id), "user": _user_out(user)}


@api.post("/auth/login")
def login(body: Credentials, db: Session = Depends(get_db)):
    username = body.username.strip().lower()
    user = db.execute(select(User).where(User.username == username)).scalar_one_or_none()
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(401, "Usuario o contraseña incorrectos")
    return {"token": create_token(user.id), "user": _user_out(user)}


@api.get("/me")
def me(user: User = Depends(current_user)):
    return _user_out(user)


# ------------------------------------------------------------------ catálogo y preferencias


@api.get("/catalog")
def get_catalog():
    return T.catalog()


@api.get("/prefs")
def get_prefs(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return T.user_prefs(db, user.id)


class PrefsIn(BaseModel):
    prefs: dict[str, str]


@api.put("/prefs")
def put_prefs(body: PrefsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    slots = T.seed()["slots"]
    for slot, ex_id in body.prefs.items():
        if slot not in slots or ex_id not in slots[slot]["opciones"]:
            raise HTTPException(400, f"Ejercicio inválido para {slot}")
        existing = db.get(SlotPref, (user.id, slot))
        if existing:
            existing.exercise_id = ex_id
        else:
            db.add(SlotPref(user_id=user.id, slot=slot, exercise_id=ex_id))
    user.onboarded = True
    db.commit()
    return T.user_prefs(db, user.id)


# ------------------------------------------------------------------ semana


class WeekIn(BaseModel):
    date: dt.date | None = None
    days_count: int = Field(ge=1, le=7)
    exact_days: list[int] = []
    routine_id: int | None = None  # rutina propia; None = la recomendada


def _get_week(db: Session, user_id: int, week_start: dt.date) -> Week | None:
    return db.execute(
        select(Week).where(Week.user_id == user_id, Week.week_start == week_start)
    ).scalar_one_or_none()


def _get_custom(db: Session, user_id: int, routine_id: int) -> CustomRoutine | None:
    r = db.get(CustomRoutine, routine_id)
    return r if r is not None and r.user_id == user_id else None


def _week_routine(db: Session, week: Week) -> dict:
    """La plantilla de la semana: la rutina propia elegida o la recomendada por cantidad de días."""
    if week.routine_id:
        r = _get_custom(db, week.user_id, week.routine_id)
        if r is not None:
            return T.custom_to_routine(r.name, json.loads(r.data))
    return T.routine_for(min(5, max(3, week.days_count)))


@api.put("/week")
def put_week(body: WeekIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    d = body.date or T.today()
    days_count = body.days_count
    if body.routine_id is not None:
        custom = _get_custom(db, user.id, body.routine_id)
        if custom is None or custom.archived:
            raise HTTPException(404, "Esa rutina no existe")
        days_count = len(json.loads(custom.data)["dias"])
    elif not 3 <= days_count <= 5:
        raise HTTPException(400, "Las rutinas recomendadas son de 3, 4 o 5 días")
    exact = sorted(set(body.exact_days))
    if exact and (len(exact) != days_count or any(x < 0 or x > 6 for x in exact)):
        raise HTTPException(400, f"Elegí exactamente {days_count} días")
    ws = T.monday_of(d)
    week = _get_week(db, user.id, ws)
    if week is None:
        week = Week(user_id=user.id, week_start=ws, days_count=days_count)
        db.add(week)
    elif week.days_count != days_count or week.routine_id != body.routine_id:
        # Los registros guardan el día y la posición dentro de la rutina: si cambia la
        # rutina quedarían mezclados con ejercicios de otra plantilla.
        has_logs = db.execute(select(ExerciseLog.id).where(
            ExerciseLog.user_id == user.id, ExerciseLog.week_start == ws).limit(1)).first()
        if has_logs:
            raise HTTPException(409, "Ya registraste entrenamientos esta semana: podés cambiar los días, "
                                     "pero la rutina recién la semana que viene")
    week.days_count = days_count
    week.routine_id = body.routine_id
    week.exact_days = ",".join(str(x) for x in exact)
    db.commit()
    return week_plan(d, user, db)


def _log_out(log: ExerciseLog | None) -> dict | None:
    if log is None:
        return None
    return {"id": log.id, "date": log.date.isoformat(), "exercise_id": log.exercise_id,
            "weight": log.weight, "sets": log.sets, "reps": log.reps, "series": T.log_sets(log)}


@api.get("/week")
def week_plan(date: dt.date | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    d = date or T.today()
    ws = T.monday_of(d)
    week = _get_week(db, user.id, ws)
    base = {"week_start": ws.isoformat(), "date": d.isoformat(), "configured": week is not None}
    if week is None:
        last = db.execute(
            select(Week).where(Week.user_id == user.id).order_by(Week.week_start.desc()).limit(1)
        ).scalar_one_or_none()
        base["last_days_count"] = last.days_count if last else None
        base["last_exact_days"] = T.exact_days_list(last) if last else []
        last_custom = _get_custom(db, user.id, last.routine_id) if last and last.routine_id else None
        base["last_routine_id"] = last_custom.id if last_custom and not last_custom.archived else None
        return base

    routine = _week_routine(db, week)
    custom = bool(routine.get("custom"))
    exact = T.exact_days_list(week)
    prefs = T.user_prefs(db, user.id)
    exs = T.exercises_by_id()
    logs = db.execute(
        select(ExerciseLog).where(ExerciseLog.user_id == user.id, ExerciseLog.week_start == ws)
    ).scalars().all()
    by_key = {(l.day_index, l.item_index): l for l in logs}

    days = []
    for i, day in enumerate(routine["dias"]):
        resolved = T.resolve_day_exercises(prefs, day["items"], custom=custom)
        items = []
        day_logs = []
        for j, item in enumerate(day["items"]):
            logged = by_key.get((i, j))
            if logged is not None and logged.slot != item["slot"]:
                logged = None  # registro de otra plantilla (la rutina cambió): no lo mezclamos
            ex_id = logged.exercise_id if logged else resolved[j]
            ex = exs.get(ex_id, {})
            last = T.last_log(db, user.id, ex_id, exclude_week_day=(ws, i))
            if logged:
                day_logs.append(logged)
            items.append({
                "item_index": j,
                "slot": item["slot"],
                "slot_label": T.SLOT_LABELS.get(item["slot"], item["slot"]),
                "exercise_id": ex_id,
                "exercise_name": ex.get("nombre", ex_id),
                "equipo": ex.get("equipo"),
                "series": item["series"],
                "reps_min": item["reps_min"],
                "reps_max": item["reps_max"],
                "descanso_seg": item["descanso_seg"],
                "logged": _log_out(logged),
                "last": _log_out(last),
                "suggestion": T.suggestion(last, item, ex.get("equipo", "")),
            })
        days.append({
            "index": i,
            "name": T.day_name(routine, i),
            "groups": T.day_groups(routine, i),
            "weekday": exact[i] if exact and i < len(exact) else None,
            "done": bool(day_logs),
            "done_date": min(l.date for l in day_logs).isoformat() if day_logs else None,
            "complete": len(day_logs) == len(items),
            "items": items,
        })

    # Qué día toca hoy
    today_index = None
    if exact and d.weekday() in exact:
        today_index = exact.index(d.weekday())
    else:
        logged_today = [l.day_index for l in logs if l.date == d]
        if logged_today:
            today_index = logged_today[0]
        else:
            today_index = next((x["index"] for x in days if not x["done"]), None)
    is_planned = T.is_planned_day(db, user.id, week, d)
    sessions_done = len(T.sessions_done_dates(db, user.id, ws))
    base.update({
        "days_count": week.days_count,
        "exact_days": exact,
        "routine_name": routine["nombre"],
        "routine_id": week.routine_id if custom else None,
        "days": days,
        "today_index": today_index,
        "today_planned": is_planned,
        "sessions_done": sessions_done,
    })
    return base


# ------------------------------------------------------------------ rutinas propias


class RoutineItemIn(BaseModel):
    exercise_id: str
    series: int = Field(ge=1, le=10)
    reps_min: int = Field(ge=1, le=50)
    reps_max: int = Field(ge=1, le=50)
    descanso_seg: int = Field(ge=15, le=600)


class RoutineDayIn(BaseModel):
    nombre: str = Field(min_length=1, max_length=40)
    items: list[RoutineItemIn] = Field(min_length=1, max_length=MAX_EXERCISES_PER_DAY)


class RoutineIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    dias: list[RoutineDayIn] = Field(min_length=1, max_length=7)


def _routine_out(r: CustomRoutine) -> dict:
    data = json.loads(r.data)
    exs = T.exercises_by_id()
    plan = T.custom_to_routine(r.name, data)
    days = []
    for d, p in zip(data["dias"], plan["dias"]):
        items = [{**it, "exercise_name": exs.get(it["exercise_id"], {}).get("nombre", it["exercise_id"]),
                  "equipo": exs.get(it["exercise_id"], {}).get("equipo"),
                  "grupo": T.slot_group(exs.get(it["exercise_id"], {}).get("slot", ""))}
                 for it in d["items"]]
        days.append({"nombre": d["nombre"], "grupos": p["grupos"], "items": items})
    return {"id": r.id, "name": r.name, "dias": days}


def _validate_routine(body: RoutineIn) -> dict:
    exs = T.exercises_by_id()
    for d in body.dias:
        for it in d.items:
            if it.exercise_id not in exs:
                raise HTTPException(400, f"Ejercicio desconocido: {it.exercise_id}")
            if it.reps_min > it.reps_max:
                raise HTTPException(400, f"{exs[it.exercise_id]['nombre']}: el mínimo de reps no puede ser mayor al máximo")
    return {"dias": [{"nombre": d.nombre.strip(), "items": [it.model_dump() for it in d.items]} for d in body.dias]}


@api.get("/routines")
def list_routines(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.execute(select(CustomRoutine).where(
        CustomRoutine.user_id == user.id, CustomRoutine.archived.is_(False)).order_by(CustomRoutine.created_at)
    ).scalars().all()
    return [_routine_out(r) for r in rows]


@api.post("/routines")
def create_routine(body: RoutineIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    data = _validate_routine(body)
    r = CustomRoutine(user_id=user.id, name=body.name.strip(), data=json.dumps(data, ensure_ascii=False))
    db.add(r)
    db.commit()
    return _routine_out(r)


@api.put("/routines/{routine_id}")
def update_routine(routine_id: int, body: RoutineIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    r = _get_custom(db, user.id, routine_id)
    if r is None or r.archived:
        raise HTTPException(404, "Esa rutina no existe")
    data = _validate_routine(body)
    r.name = body.name.strip()
    r.data = json.dumps(data, ensure_ascii=False)
    # Las semanas de ahora en adelante con esta rutina toman la nueva cantidad de días.
    n = len(data["dias"])
    for w in db.execute(select(Week).where(Week.user_id == user.id, Week.routine_id == r.id,
                                           Week.week_start >= T.monday_of(T.today()))).scalars():
        if w.days_count != n:
            w.days_count = n
            if len(T.exact_days_list(w)) != n:
                w.exact_days = ""
    db.commit()
    return _routine_out(r)


@api.delete("/routines/{routine_id}")
def delete_routine(routine_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    r = _get_custom(db, user.id, routine_id)
    if r is not None:
        r.archived = True
        db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ registros


class SetIn(BaseModel):
    weight: float = Field(ge=0, le=1000)
    reps: int = Field(ge=1, le=100)


class LogIn(BaseModel):
    id: str = Field(min_length=8, max_length=40)
    date: dt.date
    day_index: int = Field(ge=0, le=6)
    item_index: int = Field(ge=0, le=20)
    slot: str
    exercise_id: str
    # Las series hechas, en orden. Lista vacía = borrar el registro de ese ejercicio.
    series: list[SetIn] = Field(max_length=20)


class LogsIn(BaseModel):
    logs: list[LogIn]


@api.post("/logs")
def save_logs(body: LogsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    exs = T.exercises_by_id()
    results = []
    for item in body.logs:
        if item.exercise_id not in exs:
            raise HTTPException(400, f"Ejercicio desconocido: {item.exercise_id}")
        ws = T.monday_of(item.date)
        log = db.get(ExerciseLog, item.id)
        if log is not None and log.user_id != user.id:
            raise HTTPException(403, "Registro ajeno")
        if log is None:
            # Si ya había un registro para ese ejercicio de esa sesión, lo reemplazamos.
            log = db.execute(select(ExerciseLog).where(
                ExerciseLog.user_id == user.id, ExerciseLog.week_start == ws,
                ExerciseLog.day_index == item.day_index, ExerciseLog.item_index == item.item_index,
            )).scalar_one_or_none()
        if not item.series:  # desmarcó todas las series
            if log is not None:
                db.delete(log)
                db.flush()
            results.append({"id": item.id, "client_id": item.id, "deleted": True, "prs": []})
            continue
        if log is None:
            log = ExerciseLog(id=item.id, user_id=user.id)
            db.add(log)
        log.date = item.date
        log.week_start = ws
        log.day_index = item.day_index
        log.item_index = item.item_index
        log.slot = item.slot
        log.exercise_id = item.exercise_id
        sets = [{"weight": x.weight, "reps": x.reps} for x in item.series]
        log.weight, log.reps, log.sets = T.summarize_sets(sets)
        log.detail = json.dumps([[x["weight"], x["reps"]] for x in sets])
        db.flush()
        prs = T.detect_pr(db, log)
        # Entrenar ese día cuenta como "fui"
        chk = db.get(Checkin, (user.id, item.date))
        if chk is None:
            db.add(Checkin(user_id=user.id, date=item.date, went=True))
        else:
            chk.went = True
        db.flush()
        results.append({"id": log.id, "client_id": item.id, "prs": prs,
                        "exercise_name": exs[item.exercise_id]["nombre"],
                        "weight": log.weight, "reps": log.reps})
    db.commit()
    return {"results": results}


@api.delete("/logs/{log_id}")
def delete_log(log_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    log = db.get(ExerciseLog, log_id)
    if log and log.user_id == user.id:
        db.delete(log)
        db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ ¿fuiste? y estadísticas


class CheckinIn(BaseModel):
    date: dt.date
    went: bool


@api.post("/checkins")
def save_checkin(body: CheckinIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    chk = db.get(Checkin, (user.id, body.date))
    if chk is None:
        db.add(Checkin(user_id=user.id, date=body.date, went=body.went))
    else:
        chk.went = body.went
    db.commit()
    return stats(user, db)


@api.get("/checkins/pending")
def pending_checkins(date: dt.date | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Días que tenías que ir (últimos 7, sin contar hoy) y todavía no respondiste."""
    d = date or T.today()
    answered = {c.date for c in db.execute(
        select(Checkin).where(Checkin.user_id == user.id, Checkin.date >= d - timedelta(days=7))
    ).scalars()}
    created = user.created_at if user.created_at.tzinfo else user.created_at.replace(tzinfo=dt.timezone.utc)
    signup = created.astimezone(T.TZ).date()
    out = []
    for back in range(7, 0, -1):
        day = d - timedelta(days=back)
        if day in answered or day < signup:  # no preguntar por días antes de crear la cuenta
            continue
        week = _get_week(db, user.id, T.monday_of(day))
        if week and T.is_planned_day(db, user.id, week, day):
            out.append(day.isoformat())
    return {"pending": out}


@api.get("/stats")
def stats(user: User = Depends(current_user), db: Session = Depends(get_db)):
    total_sessions = db.execute(
        select(ExerciseLog.date).where(ExerciseLog.user_id == user.id).distinct()
    ).all()
    return {
        "streak": T.streak(db, user.id),
        "missed": T.missed_count(db, user.id),
        "sessions_total": len(total_sessions),
    }


# ------------------------------------------------------------------ progreso


@api.get("/progress/exercises")
def progress_exercises(user: User = Depends(current_user), db: Session = Depends(get_db)):
    exs = T.exercises_by_id()
    logs = db.execute(
        select(ExerciseLog).where(ExerciseLog.user_id == user.id).order_by(ExerciseLog.date)
    ).scalars().all()
    out: dict[str, dict] = {}
    for l in logs:
        o = out.setdefault(l.exercise_id, {
            "exercise_id": l.exercise_id, "name": exs.get(l.exercise_id, {}).get("nombre", l.exercise_id),
            "musculo": exs.get(l.exercise_id, {}).get("musculo_principal"),
            "count": 0, "best_weight": 0, "best_e1rm": 0, "best_reps": 0, "last_date": None,
            "first_e1rm": None, "last_e1rm": None, "first_reps": None, "last_reps": None,
        })
        sets = T.log_sets(l)
        e = T.best_e1rm(sets)
        o["count"] += 1
        o["best_weight"] = max(o["best_weight"], l.weight)
        o["best_reps"] = max(o["best_reps"], max(x["reps"] for x in sets))
        if o["first_reps"] is None:
            o["first_reps"] = l.reps
        o["last_reps"] = l.reps
        o["best_e1rm"] = round(max(o["best_e1rm"], e), 1)
        o["last_date"] = l.date.isoformat()
        if o["first_e1rm"] is None:
            o["first_e1rm"] = round(e, 1)
        o["last_e1rm"] = round(e, 1)
    return sorted(out.values(), key=lambda x: x["last_date"], reverse=True)


def _progress_row(l: ExerciseLog) -> dict:
    sets = T.log_sets(l)
    return {"date": l.date.isoformat(), "weight": l.weight, "sets": l.sets, "reps": l.reps, "series": sets,
            "volume": round(sum(x["weight"] * x["reps"] for x in sets), 1),
            "e1rm": round(T.best_e1rm(sets), 1)}


@api.get("/progress/exercise/{exercise_id}")
def progress_exercise(exercise_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    logs = db.execute(
        select(ExerciseLog).where(ExerciseLog.user_id == user.id, ExerciseLog.exercise_id == exercise_id)
        .order_by(ExerciseLog.date, ExerciseLog.created_at)
    ).scalars().all()
    ex = T.exercises_by_id().get(exercise_id, {})
    return {
        "exercise_id": exercise_id,
        "name": ex.get("nombre", exercise_id),
        "logs": [_progress_row(l) for l in logs],
    }


# ------------------------------------------------------------------ peso corporal


class GoalIn(BaseModel):
    start_weight: float = Field(gt=20, lt=400)
    target_weight: float = Field(gt=20, lt=400)
    deadline: dt.date
    start_date: dt.date | None = None


@api.put("/goal")
def put_goal(body: GoalIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    start = body.start_date or T.today()
    if body.deadline <= start:
        raise HTTPException(400, "La fecha límite tiene que ser posterior a hoy")
    if body.start_weight == body.target_weight:
        raise HTTPException(400, "La meta tiene que ser distinta de tu peso actual")
    goal = db.get(Goal, user.id)
    if goal is None:
        goal = Goal(user_id=user.id, start_weight=0, target_weight=0, start_date=start, deadline=body.deadline)
        db.add(goal)
    goal.start_weight = body.start_weight
    goal.target_weight = body.target_weight
    goal.start_date = start
    goal.deadline = body.deadline
    # El peso inicial también cuenta como primer pesaje
    wi = db.execute(select(WeighIn).where(WeighIn.user_id == user.id, WeighIn.date == start)).scalar_one_or_none()
    if wi is None:
        db.add(WeighIn(user_id=user.id, date=start, weight=body.start_weight))
    else:
        wi.weight = body.start_weight
    db.commit()
    return body_progress(user, db)


class WeighInIn(BaseModel):
    date: dt.date
    weight: float = Field(gt=20, lt=400)


@api.post("/weighins")
def add_weighin(body: WeighInIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    wi = db.execute(select(WeighIn).where(WeighIn.user_id == user.id, WeighIn.date == body.date)).scalar_one_or_none()
    if wi is None:
        db.add(WeighIn(user_id=user.id, date=body.date, weight=body.weight))
    else:
        wi.weight = body.weight
    db.commit()
    return body_progress(user, db)


@api.delete("/weighins/{weighin_id}")
def delete_weighin(weighin_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    wi = db.get(WeighIn, weighin_id)
    if wi and wi.user_id == user.id:
        db.delete(wi)
        db.commit()
    return body_progress(user, db)


@api.get("/body")
def body_progress(user: User = Depends(current_user), db: Session = Depends(get_db)):
    goal = db.get(Goal, user.id)
    weighins = db.execute(
        select(WeighIn).where(WeighIn.user_id == user.id).order_by(WeighIn.date)
    ).scalars().all()
    d = T.today()
    ws = T.monday_of(d)
    out = {
        "weighins": [{"id": w.id, "date": w.date.isoformat(), "weight": w.weight} for w in weighins],
        "weighed_this_week": any(w.date >= ws for w in weighins),
        "goal": None,
    }
    if goal:
        current = weighins[-1].weight if weighins else goal.start_weight
        total = goal.target_weight - goal.start_weight
        pct = (current - goal.start_weight) / total * 100
        days_total = (goal.deadline - goal.start_date).days
        days_gone = max(0, min(days_total, (d - goal.start_date).days))
        prev = weighins[-2].weight if len(weighins) >= 2 else None
        out["goal"] = {
            "start_weight": goal.start_weight,
            "target_weight": goal.target_weight,
            "start_date": goal.start_date.isoformat(),
            "deadline": goal.deadline.isoformat(),
            "current_weight": current,
            "progress_pct": round(pct, 1) + 0.0,  # + 0.0 evita mostrar "-0"
            "time_pct": round(days_gone / days_total * 100, 1) if days_total else 100,
            "days_left": max(0, (goal.deadline - d).days),
            "last_change_pct": round((current - prev) / total * 100, 1) + 0.0 if prev is not None else None,
            "last_change_kg": round(current - prev, 2) + 0.0 if prev is not None else None,
        }
    return out


# ------------------------------------------------------------------ push


class SubIn(BaseModel):
    endpoint: str
    keys: dict[str, str]


@api.post("/push/subscribe")
def subscribe(body: SubIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    sub = db.execute(select(PushSub).where(PushSub.endpoint == body.endpoint)).scalar_one_or_none()
    if sub is None:
        sub = PushSub(endpoint=body.endpoint, user_id=user.id, p256dh="", auth="")
        db.add(sub)
    sub.user_id = user.id
    sub.p256dh = body.keys.get("p256dh", "")
    sub.auth = body.keys.get("auth", "")
    db.commit()
    return {"ok": True}


@api.post("/push/test")
def push_test(user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not push.push_enabled():
        raise HTTPException(400, "Faltan las claves VAPID en el servidor")
    n = push.send_to_user(db, user.id, {"title": "¡Notificaciones activadas! 💪",
                                         "body": "Así te vamos a preguntar si fuiste al gym.", "url": "/"})
    return {"sent": n}


def _daily_messages(db: Session, user: User, d: dt.date) -> list[dict]:
    msgs = []
    ws = T.monday_of(d)
    week = _get_week(db, user.id, ws)
    if week is None:
        if d.weekday() <= 2:
            msgs.append({"title": "Armá tu semana", "body": "Todavía no elegiste cuántos días vas a ir esta semana.",
                         "url": "/"})
    else:
        trained = d in T.sessions_done_dates(db, user.id, ws)
        answered = db.get(Checkin, (user.id, d)) is not None
        if not trained and not answered and T.is_planned_day(db, user.id, week, d):
            msgs.append({"title": "¿Fuiste al gimnasio hoy? 🏋️",
                         "body": "Hoy te tocaba entrenar. Contestá y mantené la racha.",
                         "type": "checkin", "date": d.isoformat(), "url": f"/checkin?date={d.isoformat()}"})
    if d.weekday() == 6 and db.get(Goal, user.id) is not None:
        has = db.execute(select(WeighIn).where(WeighIn.user_id == user.id, WeighIn.date >= ws)).first()
        if not has:
            msgs.append({"title": "Pesaje semanal ⚖️", "body": "Cerrá la semana anotando tu peso.",
                         "url": "/peso"})
    return msgs


@api.get("/cron/daily")
def cron_daily(authorization: str | None = Header(default=None), db: Session = Depends(get_db)):
    """Lo llama Vercel Cron todos los días a las 20:00 de Buenos Aires (23:00 UTC)."""
    if not CRON_SECRET or authorization != f"Bearer {CRON_SECRET}":
        raise HTTPException(401, "No autorizado")
    d = T.today()
    sent = 0
    for user in db.execute(select(User)).scalars().all():
        for msg in _daily_messages(db, user, d):
            sent += push.send_to_user(db, user.id, msg)
    return {"date": d.isoformat(), "sent": sent}


app.include_router(api)


# ------------------------------------------------------------------ frontend (solo local)
# En Vercel el frontend lo sirve Vercel. Localmente, si existe dist/, lo servimos acá.
_DIST = os.path.join(os.path.dirname(__file__), "..", "dist")
if os.path.isdir(_DIST) and not os.environ.get("VERCEL"):
    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        file = os.path.normpath(os.path.join(_DIST, path))
        if path and file.startswith(os.path.normpath(_DIST)) and os.path.isfile(file):
            return FileResponse(file)
        return FileResponse(os.path.join(_DIST, "index.html"))
