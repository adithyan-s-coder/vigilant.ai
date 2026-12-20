"""
seed.py — populates the database with a demo user, five demo machines,
72h of realistic historical sensor readings, thresholds, cost models, and
historical failure/maintenance records, then runs the full analysis pipeline
once per machine.

Demo credentials ONLY: admin@example.com / admin123
Run from repo root: python backend/seed.py
"""
import os
import sys
import random
from datetime import datetime, timedelta, timezone

_BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from database import Base, engine, SessionLocal
import models
from auth_utils import hash_password
from analysis_pipeline import run_full_analysis


def _utc_now_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


# machine_id, name, type, profile, operating_hours
# Tuned so the 5 machines cover: 1 CRITICAL, 1 HIGH, 1 MEDIUM, 2 LOW
DEMO_MACHINES = [
    ("MTR-024", "CNC Motor MTR-024", "CNC Motor", "high_risk", 4200),
    ("P-102", "Pump P-102", "Centrifugal Pump", "stable", 4000),
    ("C-014", "Compressor C-014", "Air Compressor", "critical", 3800),
    ("H-008", "Hydraulic Unit H-008", "Hydraulic Unit", "medium_risk", 4100),
    ("F-019", "Cooling Fan F-019", "Industrial Fan", "excellent", 3500),
]

PROFILES = {
    # profile: (start_temp, start_vib, start_cur, start_load, temp_drift/hr, vib_drift/hr, cur_drift/hr)
    "excellent":   (53.0, 2.1,  8.2, 55.0, 0.00, 0.000, 0.000),
    "stable":      (57.0, 2.8,  9.2, 62.0, 0.01, 0.004, 0.003),
    "medium_risk": (63.0, 3.8, 10.4, 68.0, 0.12, 0.032, 0.015),
    "high_risk":   (64.0, 4.2, 10.8, 72.0, 0.19, 0.046, 0.026),
    "critical":    (74.0, 6.8, 13.4, 84.0, 0.34, 0.088, 0.055),
}


def generate_history(asset: models.Asset, profile_key: str, hours: int = 72, base_hours: float = 4000):
    base_temp, base_vib, base_cur, base_load, dtemp, dvib, dcur = PROFILES[profile_key]
    start_time = _utc_now_naive() - timedelta(hours=hours)

    readings = []
    for h in range(hours):
        temp = base_temp + dtemp * h + random.gauss(0, 0.35)
        vib = base_vib + dvib * h + random.gauss(0, 0.10)
        cur = base_cur + dcur * h + random.gauss(0, 0.15)
        load = max(20.0, min(100.0, base_load + random.gauss(0, 3.0)))

        readings.append(
            models.SensorReading(
                asset_id=asset.id,
                timestamp=start_time + timedelta(hours=h),
                temperature=round(max(20.0, temp), 2),
                vibration=round(max(0.0, vib), 2),
                current_amp=round(max(0.0, cur), 2),
                load_pct=round(load, 2),
                operating_hours=round(base_hours + h, 1),
            )
        )
    return readings


def seed(create_demo_user: bool = True):
    random.seed(42)
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        if create_demo_user and not db.query(models.User).filter(models.User.email == "admin@example.com").first():
            db.add(
                models.User(
                    name="Demo Admin",
                    email="admin@example.com",
                    password_hash=hash_password("admin123"),
                )
            )
            db.commit()
            print("Created demo user (demo credentials): admin@example.com / admin123")

        now = _utc_now_naive()
        for machine_id, name, mtype, profile, op_hours in DEMO_MACHINES:
            asset = db.query(models.Asset).filter(models.Asset.machine_id == machine_id).first()
            if asset:
                print(f"Skipping {machine_id}, already seeded.")
                continue

            asset = models.Asset(
                machine_id=machine_id,
                name=name,
                type=mtype,
                location="Plant Floor A",
                installation_date=now.date() - timedelta(days=800),
                operating_hours=op_hours + 72,
                status="Normal",
            )
            db.add(asset)
            db.commit()
            db.refresh(asset)

            db.add(models.AssetThreshold(asset_id=asset.id))
            db.add(models.CostModel(asset_id=asset.id))

            db.add(
                models.FailureRecord(
                    asset_id=asset.id,
                    failure_date=now - timedelta(days=180),
                    description="Bearing wear caused unexpected shutdown (historical demo record).",
                    repair_cost=265000,
                    production_loss=410000,
                )
            )
            db.add(
                models.MaintenanceRecord(
                    asset_id=asset.id,
                    maintenance_type="Scheduled inspection",
                    scheduled_at=now - timedelta(days=30),
                    completed_at=now - timedelta(days=30),
                    cost=5200,
                    downtime_hours=2,
                    notes="Routine bearing lubrication and vibration check.",
                    status="Completed",
                )
            )
            db.commit()

            readings = generate_history(asset, profile, hours=72, base_hours=op_hours)
            db.add_all(readings)
            db.commit()

            asset = db.query(models.Asset).filter(models.Asset.machine_id == machine_id).first()
            result = run_full_analysis(db, asset, persist=True)
            if "error" not in result:
                lsm = result["last_safe_moment"]
                print(
                    f"Seeded {machine_id} (72h {profile}) -> "
                    f"health={result['health']['health_score']} "
                    f"risk={result['risk']['risk_level']} ({result['risk']['risk_score']}) "
                    f"crit={result['critical_time']['estimated_critical_time_hours']}h "
                    f"window={lsm['intervention_start']}-{lsm['intervention_end']}h "
                    f"action={result['recommendation']['recommended_action']}"
                )

        print("\nSeed complete.")
    finally:
        db.close()


if __name__ == "__main__":
    seed()
