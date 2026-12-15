"""Notificaciones push (Web Push con claves VAPID)."""
import json
import logging
import os

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import PushSub

log = logging.getLogger(__name__)

VAPID_PUBLIC_KEY = os.environ.get("VAPID_PUBLIC_KEY", "")
VAPID_PRIVATE_KEY = os.environ.get("VAPID_PRIVATE_KEY", "")
VAPID_SUBJECT = os.environ.get("VAPID_SUBJECT", "mailto:admin@example.com")


def push_enabled() -> bool:
    return bool(VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY)


def send_to_user(db: Session, user_id: int, payload: dict) -> int:
    """Envía la notificación a todos los dispositivos del usuario. Devuelve cuántas salieron."""
    if not push_enabled():
        return 0
    from pywebpush import WebPushException, webpush

    sent = 0
    subs = db.execute(select(PushSub).where(PushSub.user_id == user_id)).scalars().all()
    for sub in subs:
        try:
            webpush(
                subscription_info={"endpoint": sub.endpoint, "keys": {"p256dh": sub.p256dh, "auth": sub.auth}},
                data=json.dumps(payload),
                vapid_private_key=VAPID_PRIVATE_KEY,
                vapid_claims={"sub": VAPID_SUBJECT},
                ttl=60 * 60 * 6,
            )
            sent += 1
        except WebPushException as exc:
            status = getattr(exc.response, "status_code", None)
            if status in (404, 410):  # suscripción vencida: la borramos
                db.delete(sub)
            else:
                log.warning("push falló para user %s: %s", user_id, exc)
        except Exception as exc:  # red caída u otro error: seguimos con el resto
            log.warning("push falló para user %s: %s", user_id, exc)
    db.commit()
    return sent
