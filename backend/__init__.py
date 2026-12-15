"""Carga un archivo .env (si existe) para desarrollo local. En Vercel se usan sus variables."""
import os

_env = os.path.join(os.path.dirname(__file__), "..", ".env")
if os.path.isfile(_env):
    with open(_env, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                if v.strip():
                    os.environ.setdefault(k.strip(), v.strip())
