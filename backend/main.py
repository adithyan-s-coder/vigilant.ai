"""
main.py — VIGILANT AI Engine API entrypoint.

Run with (from inside backend/):
    uvicorn main:app --reload
"""
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
import os
import sys
import logging

_BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from database import Base, engine
import models  # noqa: F401  (ensures models are registered on Base before create_all)

from routers import auth, dashboard, assets, data, predictions, intervention, maintenance, alerts, analytics, simulation, settings

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("vigilant_ai")

app = FastAPI(
    title="VIGILANT AI Engine API",
    description="Predictive-maintenance decision-support API. "
                 "Don't just predict failure. Find the last safe moment to act.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # tighten this for production deployments
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def disable_static_cache(request: Request, call_next):
    response = await call_next(request)
    if not request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        response.headers["Pragma"] = "no-cache"
    return response


@app.on_event("startup")
def on_startup():
    try:
        Base.metadata.create_all(bind=engine)
        logger.info("Database tables ensured.")
        if os.getenv("VERCEL") and str(engine.url).startswith("sqlite"):
            from database import SessionLocal
            db = SessionLocal()
            try:
                has_user = db.query(models.User).first() is not None
                has_asset = db.query(models.Asset).first() is not None
            finally:
                db.close()
            if not has_user and not has_asset:
                import seed as seed_mod
                seed_mod.seed(create_demo_user=False)
                logger.info("Demo assets seeded on serverless SQLite DB (no demo user created).")
    except Exception:
        logger.exception("Database initialization failed during startup.")


# Never leak raw stack traces to the client (spec section 45).
@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s", request.url)
    return JSONResponse(
        status_code=500,
        content={"detail": "An unexpected server error occurred. Please try again."},
    )


app.include_router(auth.router)
app.include_router(dashboard.router)
app.include_router(assets.router)
app.include_router(data.router)
app.include_router(predictions.router)
app.include_router(intervention.router)
app.include_router(maintenance.router)
app.include_router(alerts.router)
app.include_router(analytics.router)
app.include_router(simulation.router)
app.include_router(settings.router)


@app.get("/api/health")
def health_check():
    return {"status": "ok", "service": "vigilant-ai-engine"}


@app.get("/", include_in_schema=False)
def root_redirect():
    return RedirectResponse(url="/login.html")


# Serve the plain HTML/CSS/JS frontend directly from FastAPI so the whole
# app can be run with a single `uvicorn` command during the demo.
_frontend_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "frontend")
if os.path.isdir(_frontend_dir):
    app.mount("/", StaticFiles(directory=_frontend_dir, html=True), name="frontend")
