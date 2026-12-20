"""
analysis_pipeline.py

Wires together the full Three-Clock pipeline:

Machine Data -> Anomaly Detection -> Deterioration Analysis -> Health Score
-> Critical-Time / RUL Estimation -> Risk Engine -> VIGILANT AI Engine
-> Cost & Recommendation -> stored Prediction / InterventionWindow / Alert
"""
from typing import List, Dict
from sqlalchemy.orm import Session

from ml.anomaly_detection import detect_anomalies, latest_anomaly_summary
from ml.deterioration_analysis import analyze_deterioration
from ml.health_score import calculate_health_score
from ml.rul_estimator import estimate_critical_time
from ml.last_safe_moment_engine import calculate_last_safe_moment
from ml.risk_engine import calculate_risk
from ml.cost_engine import estimate_cost_of_waiting
from ml.recommendation_engine import build_reasons, recommend_action
from notifications import send_critical_email_alert

import models


def _readings_to_dicts(readings) -> List[Dict]:
    return [
        {
            "timestamp": r.timestamp,
            "temperature": r.temperature,
            "vibration": r.vibration,
            "current_amp": r.current_amp,
            "load_pct": r.load_pct,
        }
        for r in readings
    ]


def _thresholds_dict(asset: "models.Asset") -> Dict:
    t = asset.thresholds
    if not t:
        return {
            "temperature_limit": 90.0,
            "vibration_limit": 10.0,
            "current_limit": 18.0,
            "load_limit": 100.0,
            "critical_health_threshold": 45.0,
        }
    return {
        "temperature_limit": t.temperature_limit,
        "vibration_limit": t.vibration_limit,
        "current_limit": t.current_limit,
        "load_limit": t.load_limit,
        "critical_health_threshold": t.critical_health_threshold,
    }


def run_full_analysis(db: Session, asset: "models.Asset", persist: bool = True) -> Dict:
    """
    Runs the entire pipeline for one asset using its latest sensor_readings.
    When persist=True, batch-updates changed anomaly flags and stores a new
    Prediction, InterventionWindow, and stage-based Alert
    (Warning -> Intervention Window -> Critical -> Failure).
    """
    # Cap fetch to the latest 200 readings so ML stays fast over remote cloud DBs.
    readings = (
        db.query(models.SensorReading)
        .filter(models.SensorReading.asset_id == asset.id)
        .order_by(models.SensorReading.timestamp.desc())
        .limit(200)
        .all()
    )
    readings.reverse()
    data = _readings_to_dicts(readings)

    if not data:
        return {"error": "No sensor readings available for this asset yet."}

    # 1. Anomaly detection across the machine's readings
    anomaly_flagged = detect_anomalies(data)
    if persist:
        changed_rows = []
        for orm_row, flagged in zip(readings, anomaly_flagged):
            new_flag = 1 if flagged.get("is_anomaly") else 0
            new_score = float(flagged.get("anomaly_score", 0.0))
            if (orm_row.is_anomaly or 0) != new_flag or abs((orm_row.anomaly_score or 0.0) - new_score) > 1e-4:
                changed_rows.append({"id": orm_row.id, "is_anomaly": new_flag, "anomaly_score": new_score})
        if changed_rows:
            db.bulk_update_mappings(models.SensorReading, changed_rows)

    window = anomaly_flagged[-50:] if len(anomaly_flagged) > 50 else anomaly_flagged
    anomaly_summary = latest_anomaly_summary(window)

    # 2. Configurable thresholds & Health score
    thresholds = _thresholds_dict(asset)
    health_result = calculate_health_score(
        window,
        thresholds=thresholds,
        anomaly_rate=anomaly_summary["anomaly_rate"],
        avg_anomaly_score=anomaly_summary["average_anomaly_score"],
    )
    health_score = health_result["health_score"]

    # Build a parallel health series across the window for slope & R^2
    health_series = [
        calculate_health_score(window[: i + 1], thresholds=thresholds)["health_score"]
        for i in range(len(window))
    ]
    previous_health = health_series[0] if health_series else health_score

    # 3. Deterioration analysis (slopes + R^2)
    deterioration = analyze_deterioration(window, health_series)

    # 4. Critical time / RUL estimation (range widens as R^2 drops)
    rul = estimate_critical_time(
        current_health=health_score,
        health_slope_per_hour=deterioration["health_slope_per_hour"],
        critical_threshold=thresholds["critical_health_threshold"],
        data_points=len(window),
        trend_r2=deterioration.get("trend_r2", 0.8),
    )

    # 5. Risk engine (0-100 using health, anomaly rate, AVERAGE anomaly score, deterioration, urgency)
    risk = calculate_risk(
        health_score=health_score,
        anomaly_rate=anomaly_summary["anomaly_rate"],
        avg_anomaly_score=anomaly_summary["average_anomaly_score"],
        deterioration_rate=deterioration.get("deterioration_rate", 0.0),
        severity_score=deterioration.get("severity_score", 0),
        critical_time_hours=rul["estimated_critical_time_hours"],
    )

    # 6. Reasons + Last-Safe-Moment engine + Recommendation
    reasons = build_reasons(
        vibration_slope=deterioration["vibration_slope_per_hour"],
        temperature_slope=deterioration["temperature_slope_per_hour"],
        health_score=health_score,
        previous_health=previous_health,
        deterioration_label=deterioration["deterioration_label"],
        critical_time_hours=rul["estimated_critical_time_hours"],
        anomaly_rate=anomaly_summary["anomaly_rate"],
    )

    lsm = calculate_last_safe_moment(
        critical_time_hours=rul["estimated_critical_time_hours"],
        range_low_hours=rul["range_low_hours"],
        range_high_hours=rul["range_high_hours"],
        confidence=rul["confidence"],
        risk_level=risk["risk_level"],
        reasons=reasons,
    )

    latest_reading = readings[-1]
    action = recommend_action(
        risk_level=risk["risk_level"],
        machine_name=asset.name,
        window_start=lsm["intervention_start"],
        window_end=lsm["intervention_end"],
        health_score=health_score,
        load_pct=latest_reading.load_pct or 60.0,
        critical_time_hours=rul["estimated_critical_time_hours"],
    )

    # 7. Cost engine (from cost_models table)
    cost_row = db.query(models.CostModel).filter(models.CostModel.asset_id == asset.id).first()
    cost_overrides = None
    if cost_row:
        cost_overrides = {
            "hourly_downtime_cost": cost_row.hourly_downtime_cost,
            "emergency_repair_cost": cost_row.emergency_repair_cost,
            "production_loss_per_incident": cost_row.production_loss_per_incident,
            "routine_maintenance_cost": cost_row.routine_maintenance_cost,
            "delayed_maintenance_cost": cost_row.delayed_maintenance_cost,
        }
    cost = estimate_cost_of_waiting(risk["risk_level"], cost_overrides)

    if persist:
        prediction = models.Prediction(
            asset_id=asset.id,
            health_score=health_score,
            risk_level=risk["risk_level"],
            critical_time_hours=rul["estimated_critical_time_hours"],
            confidence=rul["confidence"],
            deterioration_rate=deterioration["health_slope_per_hour"],
            reasons="; ".join(lsm["reason"]),
        )
        db.add(prediction)
        db.flush()

        if lsm["intervention_start"] is not None:
            iw = models.InterventionWindow(
                asset_id=asset.id,
                prediction_id=prediction.id,
                window_start_hours=lsm["intervention_start"],
                window_end_hours=lsm["intervention_end"],
                confidence=rul["confidence"],
                reason="; ".join(lsm["reason"]),
                recommendation=action["headline"],
            )
            db.add(iw)

        asset.status = "Machine Failed" if health_score <= 15 else deterioration["deterioration_label"]
        db.add(asset)

        # Stage-aware alert escalation after Warning:
        # Warning -> Intervention Window (High) -> Critical -> Failure
        crit_hrs = rul["estimated_critical_time_hours"]
        iw_start = lsm["intervention_start"]
        iw_end = lsm["intervention_end"]
        alert_spec = None
        if health_score <= 15 or (risk["risk_level"] == "CRITICAL" and crit_hrs is not None and crit_hrs <= 0 and health_score <= 25):
            alert_spec = (
                "Failure",
                f"MACHINE FAILED — {asset.name} ({asset.machine_id}) has failed",
                f"Machine {asset.name} is failing/failed (health {round(health_score)}%). Immediate shutdown and emergency repair required.",
            )
        elif risk["risk_level"] == "CRITICAL":
            alert_spec = (
                "Critical",
                f"CRITICAL — {asset.name} ({asset.machine_id}) entered CRITICAL stage",
                action["headline"],
            )
        elif risk["risk_level"] == "HIGH" or (
            risk["risk_level"] == "MEDIUM" and iw_start is not None and iw_start <= 48
        ):
            win_txt = (
                f"act between {round(iw_start, 1)}h – {round(iw_end, 1)}h"
                if iw_start is not None else "immediate scheduling advised"
            )
            alert_spec = (
                "High",
                f"INTERVENTION WINDOW — {asset.name} ({asset.machine_id}) ({win_txt})",
                action["headline"],
            )
        elif risk["risk_level"] == "MEDIUM":
            alert_spec = (
                "Warning",
                f"WARNING — {asset.name} ({asset.machine_id}) shows deterioration",
                action["headline"],
            )

        if alert_spec:
            sev, alert_title, alert_msg = alert_spec
            existing_unread = (
                db.query(models.Alert.id)
                .filter(
                    models.Alert.asset_id == asset.id,
                    models.Alert.severity == sev,
                    models.Alert.is_read == 0,
                )
                .first()
            )
            if not existing_unread:
                db.add(
                    models.Alert(
                        asset_id=asset.id,
                        severity=sev,
                        title=alert_title,
                        message=alert_msg,
                    )
                )
                if sev in ("Critical", "Failure"):
                    target_user = db.query(models.User).first()
                    if target_user:
                        send_critical_email_alert(
                            recipient_email=target_user.email,
                            recipient_name=target_user.name,
                            machine_name=asset.name,
                            machine_id=asset.machine_id,
                            health_score=health_score,
                            window_summary=lsm["recommendation_summary"],
                            recommendation_headline=alert_msg,
                        )

        db.commit()

    return {
        "machine_id": asset.machine_id,
        "machine_name": asset.name,
        "latest_reading": {
            "temperature": latest_reading.temperature,
            "vibration": latest_reading.vibration,
            "current": latest_reading.current_amp,
            "load": latest_reading.load_pct,
            "timestamp": latest_reading.timestamp.isoformat(),
        },
        "thresholds": thresholds,
        "health": health_result,
        "anomaly": anomaly_summary,
        "deterioration": deterioration,
        "critical_time": rul,
        "risk": risk,
        "last_safe_moment": lsm,
        "recommendation": action,
        "cost_analysis": cost,
        "reasons": lsm["reason"],
    }
