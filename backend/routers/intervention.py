from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from database import get_db
import models
from auth_utils import get_current_user

router = APIRouter(prefix="/api/intervention-windows", tags=["intervention-windows"])


@router.get("")
def list_intervention_windows(db: Session = Depends(get_db), user=Depends(get_current_user)):
    assets = db.query(models.Asset).all()
    if not assets:
        return []
    all_iws = (
        db.query(models.InterventionWindow)
        .order_by(models.InterventionWindow.created_at.desc(), models.InterventionWindow.id.desc())
        .all()
    )
    latest_iw_by_asset = {}
    for iw in all_iws:
        if iw.asset_id not in latest_iw_by_asset:
            latest_iw_by_asset[iw.asset_id] = iw

    all_preds = (
        db.query(models.Prediction)
        .order_by(models.Prediction.created_at.desc(), models.Prediction.id.desc())
        .all()
    )
    latest_pred_by_asset = {}
    for p in all_preds:
        if p.asset_id not in latest_pred_by_asset:
            latest_pred_by_asset[p.asset_id] = p

    out = []
    for a in assets:
        iw = latest_iw_by_asset.get(a.id)
        if not iw:
            continue
        pred = latest_pred_by_asset.get(a.id)
        out.append({
            "machine_id": a.machine_id,
            "name": a.name,
            "risk_level": pred.risk_level if pred else "MEDIUM",
            "health_score": pred.health_score if pred else None,
            "critical_time_hours": pred.critical_time_hours if pred else None,
            "window_start_hours": iw.window_start_hours,
            "window_end_hours": iw.window_end_hours,
            "confidence": iw.confidence,
            "reason": iw.reason,
            "recommendation": iw.recommendation,
            "updated_at": iw.created_at.isoformat(),
        })
    out.sort(key=lambda x: (x["window_start_hours"] is None, x["window_start_hours"]))
    return out
