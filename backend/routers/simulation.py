import random
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
import models
from schemas import SimulationRequest
from auth_utils import get_current_user
from analysis_pipeline import run_full_analysis

router = APIRouter(prefix="/api/simulation", tags=["simulation"])

SCENARIOS = {
    "Healthy": {"temp_drift": -0.05, "vib_drift": -0.02, "cur_drift": -0.01, "noise": 0.25},
    "Healthy Machine": {"temp_drift": -0.05, "vib_drift": -0.02, "cur_drift": -0.01, "noise": 0.25},
    "Temporary Anomaly": {"temp_drift": 0.0, "vib_drift": 0.0, "cur_drift": 0.0, "noise": 0.3, "spike": True},
    "Gradual Deterioration": {"temp_drift": 0.35, "vib_drift": 0.15, "cur_drift": 0.05, "noise": 0.4},
    "Rapid Deterioration": {"temp_drift": 0.9, "vib_drift": 0.35, "cur_drift": 0.12, "noise": 0.5},
    "Near Failure": {"temp_drift": 1.4, "vib_drift": 0.55, "cur_drift": 0.2, "noise": 0.6},
}

SEVERITY_MULTIPLIER = {"low": 0.6, "medium": 1.0, "high": 1.6}


@router.post("/run")
def run_simulation(payload: SimulationRequest, db: Session = Depends(get_db), user=Depends(get_current_user)):
    asset = db.query(models.Asset).filter(models.Asset.machine_id == payload.machine_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found")

    if payload.scenario not in SCENARIOS:
        raise HTTPException(status_code=400, detail=f"Unknown scenario. Choose from: {list(SCENARIOS.keys())}")

    if payload.duration_hours < 1 or payload.duration_hours > 500:
        raise HTTPException(status_code=400, detail="duration_hours must be between 1 and 500")

    before = run_full_analysis(db, asset, persist=False)

    cfg = SCENARIOS[payload.scenario]
    mult = SEVERITY_MULTIPLIER.get(payload.severity, 1.0)

    last = (
        db.query(models.SensorReading)
        .filter(models.SensorReading.asset_id == asset.id)
        .order_by(models.SensorReading.timestamp.desc())
        .first()
    )
    start_temp = last.temperature if last else 60.0
    start_vib = last.vibration if last else 3.0
    start_cur = last.current_amp if last else 9.0
    start_load = last.load_pct if last else 60.0
    start_hours = last.operating_hours if last else asset.operating_hours or 1000.0
    now_naive = datetime.now(timezone.utc).replace(tzinfo=None)
    start_ts = (last.timestamp if last else now_naive) + timedelta(hours=1)

    reading_dicts = []
    generated_preview = []
    for h in range(payload.duration_hours):
        temp = start_temp + cfg["temp_drift"] * mult * h + random.gauss(0, cfg["noise"])
        vib = start_vib + cfg["vib_drift"] * mult * h + random.gauss(0, cfg["noise"] * 0.3)
        cur = start_cur + cfg["cur_drift"] * mult * h + random.gauss(0, cfg["noise"] * 0.2)
        load = max(10.0, min(100.0, start_load + random.gauss(0, 3)))

        if cfg.get("spike") and h in (max(0, payload.duration_hours // 3), max(0, payload.duration_hours // 2)):
            vib += 4.0 * mult
            temp += 6.0 * mult

        ts = start_ts + timedelta(hours=h)
        row = {
            "asset_id": asset.id,
            "timestamp": ts,
            "temperature": round(max(20.0, temp), 2),
            "vibration": round(max(0.0, vib), 2),
            "current_amp": round(max(0.0, cur), 2),
            "load_pct": round(load, 2),
            "operating_hours": round(start_hours + h, 1),
            "is_anomaly": 0,
            "anomaly_score": 0.0,
        }
        reading_dicts.append(row)
        generated_preview.append({
            "timestamp": ts.isoformat(),
            "temperature": row["temperature"],
            "vibration": row["vibration"],
            "current": row["current_amp"],
            "load": row["load_pct"],
        })

    # Single batched INSERT instead of N individual ORM inserts
    db.bulk_insert_mappings(models.SensorReading, reading_dicts)
    asset.operating_hours = reading_dicts[-1]["operating_hours"]
    db.add(asset)
    db.commit()

    after = run_full_analysis(db, asset, persist=True)

    return {
        "scenario": payload.scenario,
        "severity": payload.severity,
        "duration_hours": payload.duration_hours,
        "before": before,
        "after": after,
        "generated_readings": generated_preview,
    }
