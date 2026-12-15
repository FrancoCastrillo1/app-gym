# Punto de entrada para Vercel: expone la app FastAPI como función serverless.
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from backend.main import app  # noqa: E402,F401
