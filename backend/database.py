"""
Database connection setup using SQLAlchemy.
Reads connection info from environment variables (see .env.example).
Uses MySQL in production. Defaults to a local SQLite file ONLY for quick
local demo runs if MySQL isn't configured, so the app can still boot;
set DATABASE_URL to your MySQL DSN for the real deployment.
"""
import os
import ssl
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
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
elif DATABASE_URL.startswith("mysql://"):
    DATABASE_URL = DATABASE_URL.replace("mysql://", "mysql+pymysql://", 1)

# Fallback so the app is runnable out-of-the-box during evaluation without
# requiring a live MySQL server. In real deployment, DATABASE_URL should
# always point at a persistent MySQL/Postgres database.
_engine_kwargs = {"pool_pre_ping": True}
if DATABASE_URL.startswith("sqlite"):
    _engine_kwargs["connect_args"] = {"check_same_thread": False}
elif DATABASE_URL.startswith("mysql+pymysql://"):
    _parts = urlsplit(DATABASE_URL)
    _query = dict(parse_qsl(_parts.query, keep_blank_values=True))
    _ssl_requested = (
        "tidbcloud.com" in (_parts.hostname or "").lower()
        or os.getenv("DB_SSL", "").lower() in ("1", "true", "yes")
        or any(k in _query for k in ("ssl", "ssl-mode", "ssl_mode", "sslmode"))
    )
    # Remove query flags PyMySQL doesn't accept directly and pass connect_args instead.
    for _k in ("ssl", "ssl-mode", "ssl_mode", "sslmode"):
        _query.pop(_k, None)
    DATABASE_URL = urlunsplit(_parts._replace(query=urlencode(_query)))
    if _ssl_requested:
        _ctx = ssl.create_default_context()
        try:
            import certifi
            _ctx.load_verify_locations(certifi.where())
        except Exception:
            pass
        _engine_kwargs["connect_args"] = {"ssl": _ctx}

engine = create_engine(DATABASE_URL, **_engine_kwargs)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
