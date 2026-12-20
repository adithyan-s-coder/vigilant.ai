import io
import csv
import math
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from sqlalchemy.orm import Session

from database import get_db
import models
from auth_utils import get_current_user
from analysis_pipeline import run_full_analysis

router = APIRouter(prefix="/api/data", tags=["data"])

REQUIRED_COLUMNS = {
    "timestamp", "machine_id", "temperature", "vibration", "current", "load", "operating_hours"
}


def _parse_finite(val: str, name: str, min_val: float = None, max_val: float = None) -> float:
    num = float(val)
    if not math.isfinite(num):
        raise ValueError(f"{name} must be a finite number")
    if min_val is not None and num < min_val:
        raise ValueError(f"{name} ({num}) below minimum {min_val}")
    if max_val is not None and num > max_val:
        raise ValueError(f"{name} ({num}) above maximum {max_val}")
    return num


def _parse_timestamp(raw: str) -> datetime:
    ts_raw = raw.strip()
    try:
        return datetime.fromisoformat(ts_raw)
    except ValueError:
        for fmt in ("%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S"):
            try:
                return datetime.strptime(ts_raw, fmt)
            except ValueError:
                continue
        raise ValueError(f"invalid timestamp '{ts_raw}'")


@router.post("/upload")
async def upload_csv(file: UploadFile = File(...), db: Session = Depends(get_db), user=Depends(get_current_user)):
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Only .csv files are supported")

    raw = await file.read()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="File is not valid UTF-8 text")

    reader = csv.DictReader(io.StringIO(text))
    if reader.fieldnames is None:
        raise HTTPException(status_code=400, detail="CSV appears to be empty")

    columns = set(c.strip() for c in reader.fieldnames if c)
    missing = REQUIRED_COLUMNS - columns
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"Missing required columns: {', '.join(sorted(missing))}",
        )

    # Load all assets ONCE instead of querying inside every CSV row
    all_assets = db.query(models.Asset).all()
    asset_by_machine_id = {a.machine_id: a for a in all_assets}
    asset_by_id = {a.id: a for a in all_assets}

    inserted = 0
    skipped = 0
    errors = []
    touched_asset_ids = set()
    rows_to_insert = []
    latest_op_hours = {}

    for i, row in enumerate(reader, start=2):
        try:
            machine_id = (row.get("machine_id") or "").strip()
            asset = asset_by_machine_id.get(machine_id)
            if not asset:
                errors.append(f"Row {i}: unknown machine_id '{machine_id}', skipped")
                skipped += 1
                continue

            ts = _parse_timestamp(row["timestamp"])
            temp = _parse_finite(row["temperature"], "temperature", -50, 500)
            vib = _parse_finite(row["vibration"], "vibration", 0, 200)
            cur = _parse_finite(row["current"], "current", 0, 500)
            load = _parse_finite(row["load"], "load", 0, 150)
            op_hrs = _parse_finite(row["operating_hours"], "operating_hours", 0)

            rows_to_insert.append({
                "asset_id": asset.id,
                "timestamp": ts,
                "temperature": temp,
                "vibration": vib,
                "current_amp": cur,
                "load_pct": load,
                "operating_hours": op_hrs,
                "is_anomaly": 0,
                "anomaly_score": 0.0,
            })
            prev = latest_op_hours.get(asset.id)
            if prev is None or ts >= prev[0]:
                latest_op_hours[asset.id] = (ts, op_hrs)
            touched_asset_ids.add(asset.id)
            inserted += 1
        except (ValueError, KeyError, TypeError) as e:
            errors.append(f"Row {i}: invalid data ({e}), skipped")
            skipped += 1

    if rows_to_insert:
        db.bulk_insert_mappings(models.SensorReading, rows_to_insert)
    for asset_id in touched_asset_ids:
        asset = asset_by_id.get(asset_id)
        if asset and asset_id in latest_op_hours:
            asset.operating_hours = max(asset.operating_hours or 0, latest_op_hours[asset_id][1])
            db.add(asset)
    db.commit()

    analyzed = []
    for asset_id in touched_asset_ids:
        asset = asset_by_id.get(asset_id)
        if asset:
            res = run_full_analysis(db, asset, persist=True)
            if "error" not in res:
                analyzed.append({
                    "machine_id": asset.machine_id,
                    "health_score": res["health"]["health_score"],
                    "risk_level": res["risk"]["risk_level"],
                })

    return {
        "status": "processed",
        "rows_inserted": inserted,
        "rows_skipped": skipped,
        "assets_updated": len(touched_asset_ids),
        "assets_analyzed": analyzed,
        "errors": errors[:20],
    }
