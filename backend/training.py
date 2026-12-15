"""Lógica de entrenamiento: catálogo, plan semanal, sugerencias, récords y rachas."""
import json
import math
import os
from datetime import date, timedelta
from functools import lru_cache
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import Checkin, ExerciseLog, SlotPref, Week

TZ = ZoneInfo("America/Argentina/Buenos_Aires")

SLOT_LABELS = {
    "PECHO_HOR": "Pecho (press plano)",
    "PECHO_INC": "Pecho superior (inclinado)",
    "PECHO_AISL": "Pecho (aislamiento)",
    "ESP_VERT": "Espalda (tirón vertical)",
    "ESP_REMO": "Espalda (remo)",
    "HOMBRO_PRESS": "Hombro (press)",
    "HOMBRO_LAT": "Hombro lateral",
    "HOMBRO_POST": "Hombro posterior",
    "BIC_AISL": "Bíceps",
    "TRI_AISL": "Tríceps",
    "CUAD_COMP": "Cuádriceps (compuesto)",
    "CUAD_MAQ": "Cuádriceps (máquina)",
    "CUAD_UNI": "Pierna unilateral",
    "CUAD_AISL": "Cuádriceps (aislamiento)",
    "ISQ_BISAGRA": "Isquios (bisagra de cadera)",
    "ISQ_CURL": "Isquios (curl)",
    "GLUTEO": "Glúteos",
    "GEMELO": "Gemelos",
    "CORE": "Abdomen",
}

ROUTINE_BY_DAYS = {3: "3_ppl", 4: "4_ppl_torso", 5: "5_pplul"}

# Grupo muscular de cada slot: para filtrar ejercicios al armar una rutina propia.
MUSCLE_GROUPS = ["Pecho", "Espalda", "Hombros", "Bíceps", "Tríceps", "Cuádriceps", "Isquios", "Glúteos",
                 "Gemelos", "Abdomen"]


def slot_group(slot: str) -> str:
    for prefix, group in (("PECHO", "Pecho"), ("ESP", "Espalda"), ("HOMBRO", "Hombros"), ("BIC", "Bíceps"),
                          ("TRI", "Tríceps"), ("CUAD", "Cuádriceps"), ("ISQ", "Isquios"), ("GLUTEO", "Glúteos"),
                          ("GEMELO", "Gemelos"), ("CORE", "Abdomen")):
        if slot.startswith(prefix):
            return group
    return "Otros"


@lru_cache
def slot_defaults() -> dict[str, dict]:
    """Series, reps y descanso sugeridos por slot (los de la primera rutina recomendada que lo usa)."""
    out: dict[str, dict] = {}
    for r in seed()["rutinas"].values():
        for d in r["dias"]:
            for it in d["items"]:
                out.setdefault(it["slot"], {k: it[k] for k in ("series", "reps_min", "reps_max", "descanso_seg")})
    return out


DEFAULT_ITEM = {"series": 3, "reps_min": 8, "reps_max": 12, "descanso_seg": 90}


def custom_to_routine(name: str, data: dict) -> dict:
    """Convierte una rutina propia al mismo formato que las recomendadas del seed."""
    exs = exercises_by_id()
    dias = []
    for d in data.get("dias", []):
        items, groups = [], []
        for it in d.get("items", []):
            ex = exs.get(it["exercise_id"])
            if not ex:
                continue
            g = slot_group(ex["slot"])
            if g not in groups:
                groups.append(g)
            items.append({"slot": ex["slot"], "ejercicio_defecto": ex["id"], "series": it["series"],
                          "reps_min": it["reps_min"], "reps_max": it["reps_max"], "descanso_seg": it["descanso_seg"]})
        dias.append({"nombre": d["nombre"], "grupos": " · ".join(groups), "items": items})
    return {"nombre": name, "custom": True, "dias": dias}


@lru_cache
def seed() -> dict:
    path = os.path.join(os.path.dirname(__file__), "seed_hipertrofia.json")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


@lru_cache
def exercises_by_id() -> dict:
    return {e["id"]: e for e in seed()["ejercicios"]}


def today() -> date:
    from datetime import datetime

    return datetime.now(TZ).date()


def monday_of(d: date) -> date:
    return d - timedelta(days=d.weekday())


def routine_for(days_count: int) -> dict:
    return seed()["rutinas"][ROUTINE_BY_DAYS[days_count]]


def day_name(routine: dict, idx: int) -> str:
    return routine["dias"][idx]["nombre"]


def day_groups(routine: dict, idx: int) -> str:
    return routine["dias"][idx].get("grupos", "")


def catalog() -> dict:
    s = seed()
    exs = exercises_by_id()
    slots = []
    for slot, info in s["slots"].items():
        options = [{**exs[i], "grupo": slot_group(slot)} for i in info["opciones"] if i in exs]
        slots.append({"slot": slot, "label": SLOT_LABELS.get(slot, slot), "group": slot_group(slot),
                      "defaults": slot_defaults().get(slot, DEFAULT_ITEM), "options": options})
    routines = []
    for days, key in ROUTINE_BY_DAYS.items():
        r = s["rutinas"][key]
        routines.append({"days": days, "key": key, "name": r["nombre"], "description": r.get("descripcion", ""),
                         "day_names": [day_name(r, i) for i in range(len(r["dias"]))],
                         "day_groups": [day_groups(r, i) for i in range(len(r["dias"]))]})
    return {"slots": slots, "routines": routines, "muscle_groups": MUSCLE_GROUPS,
            "principios": s.get("principios", {})}


# ---------------------------------------------------------------- semana


def exact_days_list(week: Week) -> list[int]:
    return sorted(int(x) for x in week.exact_days.split(",") if x.strip() != "") if week.exact_days else []


def done_day_indexes(db: Session, user_id: int, week_start: date) -> dict[int, date]:
    rows = db.execute(
        select(ExerciseLog.day_index, func.min(ExerciseLog.date))
        .where(ExerciseLog.user_id == user_id, ExerciseLog.week_start == week_start)
        .group_by(ExerciseLog.day_index)
    ).all()
    return {r[0]: r[1] for r in rows}


def sessions_done_dates(db: Session, user_id: int, week_start: date) -> set[date]:
    """Días de la semana en que entrenaste: con registros o contestando "Sí, fui"."""
    rows = db.execute(
        select(ExerciseLog.date).where(
            ExerciseLog.user_id == user_id, ExerciseLog.week_start == week_start
        ).distinct()
    ).all()
    went = db.execute(
        select(Checkin.date).where(
            Checkin.user_id == user_id, Checkin.went.is_(True),
            Checkin.date >= week_start, Checkin.date < week_start + timedelta(days=7),
        )
    ).all()
    return {r[0] for r in rows} | {r[0] for r in went}


def is_planned_day(db: Session, user_id: int, week: Week, d: date) -> bool:
    """¿Ese día 'tenías que ir'?

    - Si ya hiciste todas las sesiones de la semana antes de ese día: no.
    - Con días exactos: si el día está entre los elegidos.
    - Solo con cantidad: si las sesiones que faltan no entran en los días que quedan
      sin ir ese día (o sea, había que ir sí o sí).
    """
    done_before = {x for x in sessions_done_dates(db, user_id, week.week_start) if x < d}
    remaining = week.days_count - len(done_before)
    if remaining <= 0:
        return False
    exact = exact_days_list(week)
    if exact:
        return d.weekday() in exact
    days_left = 7 - d.weekday()
    return remaining > 0 and remaining >= days_left


def resolve_day_exercises(prefs: dict[str, str], items: list[dict], custom: bool = False) -> list[str]:
    """Ejercicio de cada ítem del día: el preferido del usuario para ese slot.

    Si el slot se repite en el mismo día (ej. dos remos), la segunda vez usa el
    ejercicio por defecto de la plantilla, o el siguiente de la lista si coincide.
    """
    if custom:  # en una rutina propia el usuario eligió cada ejercicio
        return [it["ejercicio_defecto"] for it in items]
    used: set[str] = set()
    out = []
    options = seed()["slots"]
    for item in items:
        slot = item["slot"]
        choice = prefs.get(slot) or item["ejercicio_defecto"]
        if choice in used:
            choice = item["ejercicio_defecto"]
            if choice in used:
                choice = next((o for o in options.get(slot, {}).get("opciones", []) if o not in used), choice)
        used.add(choice)
        out.append(choice)
    return out


def user_prefs(db: Session, user_id: int) -> dict[str, str]:
    rows = db.execute(select(SlotPref).where(SlotPref.user_id == user_id)).scalars()
    return {p.slot: p.exercise_id for p in rows}


# ---------------------------------------------------------------- progresión


def round_step(equipo: str) -> float:
    eq = (equipo or "").lower()
    if "mancuerna" in eq:
        return 2.0
    if "barra" in eq or "máquina" in eq or "polea" in eq:
        return 2.5
    return 1.0


def log_sets(log: ExerciseLog) -> list[dict]:
    """Series de un registro: [{"weight": 60, "reps": 10}, ...].

    Los registros viejos (antes de anotar por serie) solo tienen el resumen: se
    reconstruyen como N series iguales.
    """
    if log.detail:
        try:
            return [{"weight": float(w), "reps": int(r)} for w, r in json.loads(log.detail)]
        except (ValueError, TypeError):
            pass
    return [{"weight": log.weight, "reps": log.reps} for _ in range(max(1, log.sets))]


def summarize_sets(sets: list[dict]) -> tuple[float, int, int]:
    """Resumen para comparar y graficar: (peso de la serie más pesada, reps con ese peso, cantidad)."""
    top = max(s["weight"] for s in sets)
    reps = max(s["reps"] for s in sets if s["weight"] == top)
    return top, reps, len(sets)


def best_e1rm(sets: list[dict]) -> float:
    return max(e1rm(s["weight"], s["reps"]) for s in sets)


def bump_weight(weight: float, equipo: str) -> float:
    step = round_step(equipo)
    new_w = math.ceil(weight * 1.025 / step) * step
    if new_w <= weight:
        new_w = weight + step
    return round(new_w, 2)


def suggestion(last: ExerciseLog | None, item: dict, equipo: str) -> dict | None:
    """Doble progresión, serie por serie.

    En cada serie: si llegaste al tope del rango de reps, subí el peso (~2,5%) y
    volvé al mínimo del rango; si no, mantené el peso y sumá una rep.
    """
    if last is None:
        return None
    rmin, rmax, series = item["reps_min"], item["reps_max"], item["series"]
    prev = log_sets(last)
    out = []
    for i in range(series):
        s = prev[i] if i < len(prev) else prev[-1]
        w, r = s["weight"], s["reps"]
        if w <= 0:  # peso corporal sin lastre
            out.append({"weight": 0, "reps": min(rmax, max(rmin, r + 1)) if r < rmax else r})
        elif r >= rmax:
            out.append({"weight": bump_weight(w, equipo), "reps": rmin})
        else:
            out.append({"weight": w, "reps": max(rmin, r + 1)})
    up = [o["weight"] > (prev[i] if i < len(prev) else prev[-1])["weight"] for i, o in enumerate(out)]
    if all(s["weight"] <= 0 for s in prev):
        if all(s["reps"] >= rmax for s in prev):
            text = "Llegaste al tope de reps: sumá lastre o hacé una variante más difícil."
        else:
            text = "Buscá sumar una rep en cada serie."
    elif all(up):
        text = f"¡Subí a {fmt_kg(out[0]['weight'])} kg! Llegaste a {rmax} reps en todas las series."
    elif any(up):
        text = f"Subí el peso en las series donde llegaste a {rmax} reps y sumá una rep en las demás."
    else:
        text = f"Mantené el peso y buscá sumar una rep por serie (objetivo: {rmax} reps)."
    return {"sets": out, "text": text}


def fmt_kg(w: float) -> str:
    return f"{w:g}".replace(".", ",")


def e1rm(weight: float, reps: int) -> float:
    """1RM estimado (Epley)."""
    if reps <= 1:
        return weight
    return weight * (1 + reps / 30)


def last_log(db: Session, user_id: int, exercise_id: str,
             exclude_week_day: tuple[date, int] | None = None) -> ExerciseLog | None:
    q = select(ExerciseLog).where(ExerciseLog.user_id == user_id, ExerciseLog.exercise_id == exercise_id)
    if exclude_week_day:
        ws, di = exclude_week_day
        q = q.where(~((ExerciseLog.week_start == ws) & (ExerciseLog.day_index == di)))
    q = q.order_by(ExerciseLog.date.desc(), ExerciseLog.created_at.desc()).limit(1)
    return db.execute(q).scalars().first()


def detect_pr(db: Session, log: ExerciseLog) -> list[str]:
    prev = db.execute(
        select(func.max(ExerciseLog.weight), func.count(ExerciseLog.id)).where(
            ExerciseLog.user_id == log.user_id,
            ExerciseLog.exercise_id == log.exercise_id,
            ExerciseLog.id != log.id,
        )
    ).one()
    max_w, count = prev
    if not count:
        return []
    if log.weight <= 0:
        # Peso corporal sin lastre: el récord es de repeticiones.
        max_reps = db.execute(
            select(func.max(ExerciseLog.reps)).where(
                ExerciseLog.user_id == log.user_id,
                ExerciseLog.exercise_id == log.exercise_id,
                ExerciseLog.id != log.id,
                ExerciseLog.weight <= 0,
            )
        ).scalar()
        return ["reps"] if max_reps is not None and log.reps > max_reps else []
    prs = []
    if log.weight > (max_w or 0):
        prs.append("peso")
    prev_logs = db.execute(
        select(ExerciseLog).where(
            ExerciseLog.user_id == log.user_id,
            ExerciseLog.exercise_id == log.exercise_id,
            ExerciseLog.id != log.id,
        )
    ).scalars().all()
    best = max(best_e1rm(log_sets(p)) for p in prev_logs)
    if best_e1rm(log_sets(log)) > best + 1e-9:
        prs.append("1rm")
    return prs


# ---------------------------------------------------------------- racha y fallidos


def week_completed(db: Session, user_id: int, week: Week) -> bool:
    return len(sessions_done_dates(db, user_id, week.week_start)) >= week.days_count


def streak(db: Session, user_id: int) -> dict:
    weeks = db.execute(
        select(Week).where(Week.user_id == user_id).order_by(Week.week_start.desc())
    ).scalars().all()
    current_monday = monday_of(today())
    count = 0
    best = 0
    run = 0
    expected = None
    current_done = False
    # racha actual
    for w in weeks:
        done = week_completed(db, user_id, w)
        if w.week_start == current_monday:
            current_done = done
            if done:
                count += 1
            expected = w.week_start - timedelta(days=7)
            continue
        if expected is None:
            expected = current_monday - timedelta(days=7)
        if w.week_start != expected or not done:
            break
        count += 1
        expected = w.week_start - timedelta(days=7)
    # mejor racha histórica
    prev = None
    for w in sorted(weeks, key=lambda x: x.week_start):
        if week_completed(db, user_id, w):
            run = run + 1 if prev is not None and w.week_start - prev == timedelta(days=7) and run > 0 else 1
            prev = w.week_start
        else:
            run = 0
            prev = w.week_start
        best = max(best, run)
    return {"current": count, "best": max(best, count), "current_week_done": current_done}


def missed_count(db: Session, user_id: int) -> int:
    return db.execute(
        select(func.count()).select_from(Checkin).where(Checkin.user_id == user_id, Checkin.went.is_(False))
    ).scalar_one()
