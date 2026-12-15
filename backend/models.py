from datetime import date, datetime, timezone

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(200))
    onboarded: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class SlotPref(Base):
    """Ejercicio elegido por el usuario para cada 'slot' (ej. PECHO_HOR -> Press banca)."""
    __tablename__ = "slot_prefs"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    slot: Mapped[str] = mapped_column(String(30), primary_key=True)
    exercise_id: Mapped[str] = mapped_column(String(10))


class Week(Base):
    """Plan de una semana: cuántos días y, opcionalmente, qué días exactos."""
    __tablename__ = "weeks"
    __table_args__ = (UniqueConstraint("user_id", "week_start"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    week_start: Mapped[date] = mapped_column(Date)  # siempre un lunes
    days_count: Mapped[int] = mapped_column(Integer)  # 3, 4 o 5
    # Días exactos como "0,2,4" (0 = lunes). Vacío = solo cantidad.
    exact_days: Mapped[str] = mapped_column(String(20), default="")
    # Rutina propia del usuario (None = la recomendada según la cantidad de días).
    routine_id: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None)
    closed: Mapped[bool] = mapped_column(Boolean, default=False)


class CustomRoutine(Base):
    """Rutina armada por el usuario: nombre y, por día, los ejercicios elegidos.

    data es JSON: {"dias": [{"nombre": "Pecho y tríceps", "items": [
        {"exercise_id": "EJ01", "series": 3, "reps_min": 6, "reps_max": 10, "descanso_seg": 180}, ...]}]}
    """
    __tablename__ = "custom_routines"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(40))
    data: Mapped[str] = mapped_column(Text)
    # Las borradas quedan archivadas: alguna semana vieja puede seguir apuntando a ellas.
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ExerciseLog(Base):
    """Resumen de un ejercicio en un entrenamiento: peso, series y repeticiones."""
    __tablename__ = "exercise_logs"
    # El id lo genera el cliente (UUID) para que la sincronización offline sea idempotente.
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    date: Mapped[date] = mapped_column(Date, index=True)
    week_start: Mapped[date] = mapped_column(Date, index=True)
    day_index: Mapped[int] = mapped_column(Integer)  # índice del día dentro de la plantilla
    item_index: Mapped[int] = mapped_column(Integer, default=0)  # posición del ejercicio en ese día
    slot: Mapped[str] = mapped_column(String(30))
    exercise_id: Mapped[str] = mapped_column(String(10), index=True)
    weight: Mapped[float] = mapped_column(Float)
    sets: Mapped[int] = mapped_column(Integer)
    reps: Mapped[int] = mapped_column(Integer)
    # Cada serie como JSON: [[peso, reps], ...]. weight/sets/reps quedan como resumen
    # (serie más pesada) para comparar, graficar y detectar récords rápido.
    detail: Mapped[str] = mapped_column(String(800), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Checkin(Base):
    """Respuesta a '¿fuiste al gimnasio?' de un día."""
    __tablename__ = "checkins"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    date: Mapped[date] = mapped_column(Date, primary_key=True)
    went: Mapped[bool] = mapped_column(Boolean)


class Goal(Base):
    __tablename__ = "goals"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    start_weight: Mapped[float] = mapped_column(Float)
    target_weight: Mapped[float] = mapped_column(Float)
    start_date: Mapped[date] = mapped_column(Date)
    deadline: Mapped[date] = mapped_column(Date)


class WeighIn(Base):
    __tablename__ = "weighins"
    __table_args__ = (UniqueConstraint("user_id", "date"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    date: Mapped[date] = mapped_column(Date)
    weight: Mapped[float] = mapped_column(Float)


class PushSub(Base):
    __tablename__ = "push_subs"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    endpoint: Mapped[str] = mapped_column(String(600), unique=True)
    p256dh: Mapped[str] = mapped_column(String(200))
    auth: Mapped[str] = mapped_column(String(100))
