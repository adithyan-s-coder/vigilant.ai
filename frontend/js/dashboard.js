/* dashboard.js — the most important page: what's wrong, how fast, how much time,
   what happens if we wait, what to do now. */

function trendArrow(slope, thresholdUp=0.02){
  if (slope > thresholdUp) return { cls: "trend-up", icon: "fa-arrow-up", label: "Increasing" };
  if (slope < -thresholdUp) return { cls: "trend-down", icon: "fa-arrow-down", label: "Decreasing" };
  return { cls: "trend-flat", icon: "fa-minus", label: "Stable" };
}

function sensorStatus(value, baseline, limit){
  if (value == null) return { label: "No data", cls: "neutral" };
  if (value > limit) return { label: "Over limit", cls: "critical" };
  if (value > baseline + (limit - baseline) * 0.55) return { label: "Elevated", cls: "medium" };
  return { label: "Normal", cls: "low" };
}

function healthRingSvg(score){
  const r = 46, c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score || 0));
  const offset = c - (pct / 100) * c;
  const color = pct >= 75 ? "#FFFFFF" : pct >= 50 ? "#8A8D93" : "#C8102E";
  return `
    <div class="health-ring">
      <svg width="110" height="110" viewBox="0 0 110 110">
        <circle cx="55" cy="55" r="${r}" stroke="rgba(138,141,147,0.28)" stroke-width="10" fill="none"/>
        <circle cx="55" cy="55" r="${r}" stroke="${color}" stroke-width="10" fill="none"
          stroke-dasharray="${c}" stroke-dashoffset="${offset}" stroke-linecap="round"/>
      </svg>
      <div class="ring-value"><div class="ring-num">${Math.round(pct)}</div><div class="ring-den">/ 100</div></div>
    </div>`;
}

async function initDashboard(selectedMachineId = null){
  const el = document.getElementById("page-content");
  el.innerHTML = loadingHtml("Loading dashboard...");
  try {
    const data = await Api.dashboard(selectedMachineId);
    if (!data.assets || data.assets.length === 0){
      el.innerHTML = emptyHtml("No machines yet", "Upload sensor data or add an asset to get started.");
      return;
    }
    const p = data.priority_asset;
    el.innerHTML = renderDashboard(data, p);
    const sel = document.getElementById("dash-machine-select");
    if (sel){
      sel.addEventListener("change", () => initDashboard(sel.value));
    }
    if (p && !p.error) renderDashboardCharts(p);
  } catch (err) {
    el.innerHTML = emptyHtml("Couldn't load dashboard", err.message);
  }
}

function renderDashboard(data, p){
  if (!p || p.error) {
    return emptyHtml("No prediction data yet", "Run a simulation or upload sensor data for a machine to see predictions.");
  }
  const risk = p.risk.risk_level;
  const lsm = p.last_safe_moment;
  const th = p.thresholds || { temperature_limit: 90, vibration_limit: 10, current_limit: 18, load_limit: 100 };
  const safetyState = (p.recommendation && p.recommendation.safety_state) || "Safe";
  const windowLabel = (lsm.intervention_start != null)
    ? `${fmtHours(lsm.intervention_start)} – ${fmtHours(lsm.intervention_end)}`
    : "No action needed";

  const isFailed = (p.health && p.health.health_score <= 15);
  const heroBadge = isFailed ? "MACHINE FAILED" : "VIGILANT AI";
  const heroActionText = isFailed
    ? `<b>MACHINE FAILED:</b> ${p.machine_name} has failed (health ${Math.round(p.health.health_score)}%). Immediate shutdown &amp; emergency repair required.`
    : `<b>Recommended action:</b> ${p.recommendation.headline}`;

  return `
    <div class="flex-between mb-16" style="gap:12px;flex-wrap:wrap">
      <div style="font-size:12.5px;color:var(--text-muted)">
        Three-Clock View: Failure · Cost · Safety (<b style="color:var(--text-primary)">${isFailed ? "Failed" : safetyState}</b>)
      </div>
      <div class="dash-focus-controls">
        <label for="dash-machine-select" style="font-size:12px;color:var(--text-muted);white-space:nowrap">Focus machine:</label>
        <select id="dash-machine-select" class="form-control dash-machine-select">
          ${data.assets.map(a => `<option value="${a.machine_id}" ${a.machine_id === p.machine_id ? 'selected' : ''}>${a.name} (${a.risk_level || 'N/A'})</option>`).join("")}
        </select>
        <a href="asset-detail.html?id=${encodeURIComponent(p.machine_id)}" class="btn btn-secondary btn-sm">Details</a>
      </div>
    </div>

    <!-- HERO: VIGILANT AI -->
    <div class="hero risk-${isFailed ? 'critical' : riskClass(risk).toLowerCase()}">
      <div class="hero-tag"><i class="fa-solid ${isFailed ? 'fa-circle-xmark' : 'fa-triangle-exclamation'}"></i> ${heroBadge}</div>
      <div class="hero-machine">${p.machine_name} (${p.machine_id}) · Safety Clock: <b>${isFailed ? "Failed" : safetyState}</b></div>
      <div class="hero-window">${isFailed ? "FAILED" : windowLabel}</div>
      <div class="hero-window-label">${isFailed ? "Machine has entered failure condition — take immediate action" : "Estimated intervention window (all figures are estimates, not guarantees)"}</div>
      <div class="hero-stats">
        <div class="hero-stat"><div class="hs-val">${Math.round(p.health.health_score)}%</div><div class="hs-label">Health</div></div>
        <div class="hero-stat"><div class="hs-val"><span class="pill pill-${isFailed ? 'critical' : riskClass(risk)}">${isFailed ? 'FAILURE' : risk}</span></div><div class="hs-label">Risk Level</div></div>
        <div class="hero-stat"><div class="hs-val">${lsm.confidence}%</div><div class="hs-label">Confidence</div></div>
        <div class="hero-stat"><div class="hs-val">${fmtHours(p.critical_time.estimated_critical_time_hours)}</div><div class="hs-label">Est. Critical Time</div></div>
      </div>
      <div class="hero-action">${heroActionText}</div>
    </div>

    <!-- TIMELINE -->
    <div class="card mt-24">
      <div class="card-title">Machine Timeline</div>
      ${renderTimeline(p)}
    </div>

    <div class="grid grid-2 mt-24">
      <!-- HEALTH SCORE -->
      <div class="card">
        <div class="card-title">Machine Health</div>
        <div class="health-ring-wrap">
          ${healthRingSvg(p.health.health_score)}
          <div>
            <div style="font-size:20px;font-weight:800">${p.health.status}</div>
            <div style="font-size:12.5px;color:var(--text-muted);margin-top:4px">
              Weighted temperature, vibration, current, load minus anomaly &amp; trend penalties
            </div>
          </div>
        </div>
      </div>
      <!-- WHY RECOMMENDATION -->
      <div class="card">
        <div class="card-title">Why are we recommending action now?</div>
        <ul class="reason-list">
          ${p.reasons.map(r => `<li><i class="fa-solid fa-circle-check chk"></i> ${r}</li>`).join("")}
        </ul>
      </div>
    </div>

    <!-- CONDITION CARDS -->
    <div class="grid grid-4 mt-24">
      ${conditionCard("Temperature", p.latest_reading.temperature, "°C", p.deterioration.temperature_slope_per_hour, false, 40, th.temperature_limit)}
      ${conditionCard("Vibration", p.latest_reading.vibration, "mm/s", p.deterioration.vibration_slope_per_hour, false, 0, th.vibration_limit)}
      ${conditionCard("Current", p.latest_reading.current, "A", p.deterioration.current_slope_per_hour, false, 5, th.current_limit)}
      ${conditionCard("Load", p.latest_reading.load, "%", p.deterioration.load_slope_per_hour, true, 30, th.load_limit)}
    </div>

    <!-- TREND CHARTS -->
    <div class="grid grid-2 mt-24">
      <div class="card"><div class="card-title">Temperature Trend</div><div class="chart-box"><canvas id="chart-temp"></canvas></div></div>
      <div class="card"><div class="card-title">Vibration Trend</div><div class="chart-box"><canvas id="chart-vib"></canvas></div></div>
      <div class="card"><div class="card-title">Current Trend</div><div class="chart-box"><canvas id="chart-cur"></canvas></div></div>
      <div class="card"><div class="card-title">Health Trend</div><div class="chart-box"><canvas id="chart-health"></canvas></div></div>
    </div>

    <!-- COST OF WAITING -->
    <div class="card mt-24">
      <div class="card-title">What Happens If I Wait? (Estimated Cost of Delay)</div>
      <div class="cost-cols">
        <div class="cost-col act-now">
          <h4>Act Now</h4>
          <div class="cost-row"><span>Est. Maintenance</span><b>${fmtMoney(p.cost_analysis.act_now.maintenance_cost)}</b></div>
          <div class="cost-row"><span>Est. Downtime</span><b>${p.cost_analysis.act_now.downtime_hours}h</b></div>
          <div class="cost-row"><span>Risk</span><b>${p.cost_analysis.act_now.risk}</b></div>
        </div>
        <div class="cost-col wait">
          <h4>Wait</h4>
          <div class="cost-row"><span>Est. Maintenance</span><b>${fmtMoney(p.cost_analysis.wait.maintenance_cost)}</b></div>
          <div class="cost-row"><span>Est. Downtime</span><b>${p.cost_analysis.wait.downtime_hours}h</b></div>
          <div class="cost-row"><span>Risk</span><b>${p.cost_analysis.wait.risk}</b></div>
        </div>
        <div class="cost-col failure">
          <h4>Failure</h4>
          <div class="cost-row"><span>Est. Repair</span><b>${fmtMoney(p.cost_analysis.failure.repair_cost)}</b></div>
          <div class="cost-row"><span>Est. Production Loss</span><b>${fmtMoney(p.cost_analysis.failure.production_loss)}</b></div>
          <div class="cost-row"><span>Est. Total Impact</span><b>${fmtMoney(p.cost_analysis.failure.total_impact)}+</b></div>
        </div>
      </div>
      <div style="font-size:11.5px;color:var(--text-muted);margin-top:12px">
        Figures are demonstration estimates based on configured cost assumptions, not real measurements or guaranteed outcomes.
      </div>
    </div>

    <!-- FLEET SUMMARY -->
    <div class="card mt-24">
      <div class="flex-between mb-16">
        <div class="card-title" style="margin-bottom:0">Fleet Overview</div>
        <a href="assets.html" class="btn btn-secondary btn-sm">View all assets</a>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Machine</th><th>Health</th><th>Risk</th><th>Status</th><th>Est. Intervention Window</th></tr></thead>
          <tbody>
            ${data.assets.map(a => `
              <tr class="link-row" onclick="window.location.href='asset-detail.html?id=${encodeURIComponent(a.machine_id)}'">
                <td data-label="Machine">${a.name}</td>
                <td data-label="Health">${a.health_score != null ? Math.round(a.health_score)+'%' : '—'}</td>
                <td data-label="Risk">${a.risk_level ? `<span class="pill pill-${riskClass(a.risk_level)}">${a.risk_level}</span>` : '—'}</td>
                <td data-label="Status">${a.status || '—'}</td>
                <td data-label="Intervention">${a.intervention_start != null ? fmtHours(a.intervention_start)+' – '+fmtHours(a.intervention_end) : '—'}</td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function conditionCard(label, value, unit, slope, isLoad=false, minNorm=0, limit=100){
  const t = isLoad ? trendArrow(0, 999) : trendArrow(slope);
  const st = sensorStatus(value, (minNorm + limit) / 2, limit);
  const slopeTxt = (!isLoad && slope != null) ? ` (${slope >= 0 ? '+' : ''}${Number(slope).toFixed(2)}/h)` : '';
  return `
    <div class="card sensor-card">
      <div class="flex-between" style="margin-bottom:6px">
        <div class="sc-label" style="margin-bottom:0">${label}</div>
        <span class="pill pill-${st.cls}" style="font-size:10px;padding:2px 7px">${st.label}</span>
      </div>
      <div class="sc-value">${value != null ? value : '—'}${unit}</div>
      <div class="sc-meta">Normal: ${minNorm}–${limit}${unit}</div>
      <div class="sc-trend ${t.cls}"><i class="fa-solid ${t.icon}"></i> ${t.label}${slopeTxt}</div>
    </div>`;
}

function renderTimeline(p){
  const stages = ["NORMAL", "WARNING", "INTERVENTION WINDOW", "CRITICAL", "FAILURE"];
  const stageColors = ["#E2E8F0", "#8A8D93", "#E5A952", "#FF4D6D", "#C8102E"];
  const risk = p.risk.risk_level;
  const stageIdx = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 }[risk] ?? 0;
  return `
    <div class="timeline">
      ${stages.slice(0,-1).map((s,i) => `<div class="timeline-seg seg-${i} ${i < stageIdx ? 'past' : i === stageIdx ? 'active' : ''}"></div>`).join("")}
    </div>
    <div class="timeline-labels">${stages.map((s, i) => `<span style="color:${i === stageIdx ? '#FFFFFF' : stageColors[i]};${i === stageIdx ? 'font-weight:700' : 'opacity:0.85'}">${i === stageIdx ? `<span style="color:${stageColors[i]}">● </span>` : ''}${s}</span>`).join("")}</div>
  `;
}

async function renderDashboardCharts(p){
  try {
    const [readings, history] = await Promise.all([
      Api.assetReadings(p.machine_id, 100),
      Api.predictionHistory(p.machine_id),
    ]);
    const labels = readings.map(r => new Date(r.timestamp).toLocaleString([], {month:'short', day:'numeric', hour:'2-digit'}));
    mkLine("chart-temp", labels, readings.map(r=>r.temperature), "#8A8D93");
    mkLine("chart-vib", labels, readings.map(r=>r.vibration), "#C8102E");
    mkLine("chart-cur", labels, readings.map(r=>r.current), "#FFFFFF");

    const hLabels = history.map(h => new Date(h.created_at).toLocaleString([], {month:'short', day:'numeric', hour:'2-digit'}));
    mkLine("chart-health", hLabels, history.map(h=>h.health_score), "#FFFFFF");
  } catch (e) { /* keep page usable if chart history is empty */ }
}

function mkLine(canvasId, labels, data, color){
  const ctx = document.getElementById(canvasId);
  if (!ctx) return;
  new Chart(ctx, {
    type: "line",
    data: { labels, datasets: [{ data, borderColor: color, backgroundColor: color === "#C8102E" ? "rgba(200,16,46,0.16)" : "rgba(138,141,147,0.14)", fill:true, tension:0.35, pointRadius:0, borderWidth:2 }] },
    options: {
      responsive:true, maintainAspectRatio:false,
      plugins:{ legend:{ display:false } },
      scales:{
        x:{ ticks:{ color:"#FFFFFF", maxTicksLimit:6, font:{size:10} }, grid:{ color:"rgba(138,141,147,0.18)" } },
        y:{ ticks:{ color:"#FFFFFF", font:{size:10} }, grid:{ color:"rgba(138,141,147,0.18)" } }
      }
    }
  });
}
