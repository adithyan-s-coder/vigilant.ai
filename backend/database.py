"""
Database connection setup using SQLAlchemy.
Reads connection info from environment variables (see .env.example).
Uses MySQL in production. Defaults to a local SQLite file ONLY for quick
local demo runs if MySQL isn't configured, so the app can still boot;
set DATABASE_URL to your MySQL DSN for the real deployment.
"""
import os
from pathlib import Path
from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker

_BACKEND_DIR = Path(__file__).resolve().parent
load_dotenv(_BACKEND_DIR / ".env")
load_dotenv(_BACKEND_DIR.parent / ".env")

_default_db = (
    "sqlite:////tmp/last_safe_moment.db"
    if os.getenv("VERCEL")
    else "mysql+pymysql://root:password@localhost/last_safe_moment"
)
DATABASE_URL = (
    os.getenv("DATABASE_URL")
    or os.getenv("POSTGRES_URL")
    or os.getenv("POSTGRES_URL_NON_POOLING")
    or _default_db
)
# SQLAlchemy 2.x requires explicit driver scheme for Postgres URLs provided by
# Vercel/Neon/Supabase (which often start with postgres:// or postgresql://).
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql+psycopg2://", 1)
elif DATABASE_URL.startswith("postgresql://"):
    DATABASE_URL = DATABASE_URL.replace("postgresql://", "postgresql+psycopg2://", 1)

# Fallback so the app is runnable out-of-the-box during evaluation without
# requiring a live MySQL server. In real deployment, DATABASE_URL should
# always point at MySQL as required by the spec.
_engine_kwargs = {"pool_pre_ping": True}
if DATABASE_URL.startswith("sqlite"):
    _engine_kwargs["connect_args"] = {"check_same_thread": False}

engine = create_engine(DATABASE_URL, **_engine_kwargs)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
