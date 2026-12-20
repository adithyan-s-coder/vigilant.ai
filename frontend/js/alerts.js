let ALL_ALERTS = [];

async function initAlertsPage(){
  const el = document.getElementById("page-content");
  el.innerHTML = loadingHtml("Loading alerts...");
  try {
    ALL_ALERTS = await Api.alerts();
    el.innerHTML = renderAlertsPage();
    document.getElementById("alert-search").addEventListener("input", filterAlerts);
    document.getElementById("alert-sev-filter").addEventListener("change", filterAlerts);
    filterAlerts();
  } catch (err) {
    el.innerHTML = emptyHtml("Couldn't load alerts", err.message);
  }
}

function renderAlertsPage(){
  return `
    <div class="card">
      <div class="filter-bar">
        <input class="form-control search-input" id="alert-search" placeholder="Search alerts...">
        <select class="form-control filter-select" id="alert-sev-filter">
          <option value="">All severities</option>
          <option value="Warning">Warning</option>
          <option value="High">Intervention Window</option>
          <option value="Critical">Critical</option>
          <option value="Failure">Machine Failed</option>
          <option value="Info">Info</option>
        </select>
      </div>
      <div id="alerts-list"></div>
    </div>
  `;
}

function alertStageMeta(sev){
  switch (sev){
    case "Failure": return { label: "MACHINE FAILED", pill: "pill-critical", cls: "failure" };
    case "Critical": return { label: "CRITICAL", pill: "pill-critical", cls: "critical" };
    case "High": return { label: "INTERVENTION WINDOW", pill: "pill-high", cls: "high" };
    case "Warning": return { label: "WARNING", pill: "pill-medium", cls: "warning" };
    default: return { label: (sev || "INFO").toUpperCase(), pill: "pill-neutral", cls: "info" };
  }
}

function filterAlerts(){
  const q = (document.getElementById("alert-search").value || "").toLowerCase();
  const sev = document.getElementById("alert-sev-filter").value;
  const filtered = ALL_ALERTS.filter(a =>
    ((a.title || "").toLowerCase().includes(q) || (a.machine_name || "").toLowerCase().includes(q) || (a.message || "").toLowerCase().includes(q)) &&
    (!sev || a.severity === sev)
  );
  const list = document.getElementById("alerts-list");
  if (!filtered.length){ list.innerHTML = emptyHtml("No alerts found", "Nothing matches your current filters."); return; }
  list.innerHTML = filtered.map(a => {
    const meta = alertStageMeta(a.severity);
    return `
    <div class="alert-item ${a.is_read ? '' : 'unread'} ${meta.cls}">
      <div class="alert-sev ${meta.cls}"></div>
      <div style="flex:1;min-width:0">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:3px">
          <span class="pill ${meta.pill}" style="font-size:10px;padding:2px 8px">${meta.label}</span>
          <div class="alert-title">${escHtml(a.title)}</div>
        </div>
        <div class="alert-msg">${escHtml(a.message)}</div>
        <div class="alert-time">${escHtml(a.machine_name || '')} · ${fmtDate(a.created_at)}</div>
      </div>
      ${!a.is_read ? `<button class="btn btn-secondary btn-sm" onclick="markRead(${a.id})">Mark read</button>` : ''}
    </div>`;
  }).join("");
}

async function markRead(id){
  try {
    await Api.markAlertRead(id);
    const a = ALL_ALERTS.find(x => x.id === id);
    if (a) a.is_read = true;
    filterAlerts();
    if (typeof refreshBellAlerts === "function") refreshBellAlerts();
  } catch (err) {
    showToast(err.message, "error");
  }
}
