let MAINT_ASSETS = [];
let MAINT_RECORDS = [];

function getLastScheduledForMachine(machineId){
  let latest = null;
  for (const r of MAINT_RECORDS){
    if (r.machine_id === machineId && r.scheduled_at){
      if (!latest || new Date(r.scheduled_at) > new Date(latest)){
        latest = r.scheduled_at;
      }
    }
  }
  return latest;
}

async function initMaintenancePage(){
  const el = document.getElementById("page-content");
  el.innerHTML = loadingHtml("Loading maintenance records...");
  const params = new URLSearchParams(window.location.search);
  const preselectMachine = params.get("machine_id");
  try {
    const [records, assets] = await Promise.all([Api.maintenance(), Api.assets()]);
    MAINT_RECORDS = records;
    MAINT_ASSETS = assets;
    el.innerHTML = renderMaintenancePage(records);
    document.getElementById("new-maint-btn").addEventListener("click", () => openMaintForm());
    if (preselectMachine){
      openMaintForm(preselectMachine);
    }
  } catch (err) {
    el.innerHTML = emptyHtml("Couldn't load maintenance", err.message);
  }
}

function renderMaintenancePage(records){
  const groups = { Recommended: [], Scheduled: [], "In Progress": [], Completed: [], Cancelled: [] };
  records.forEach(r => { (groups[r.status] || (groups[r.status] = [])).push(r); });

  const overallLastScheduled = records
    .map(r => r.scheduled_at)
    .filter(Boolean)
    .sort((a, b) => new Date(b) - new Date(a))[0] || null;

  return `
    <div class="flex-between mb-16" style="gap:12px;flex-wrap:wrap">
      <div>
        <div class="section-sub" style="margin-bottom:4px">Recommended, scheduled, and completed maintenance across the fleet.</div>
        <div style="font-size:12px;color:var(--smoke)">
          <i class="fa-regular fa-calendar-check" style="margin-right:4px"></i>
          Last Scheduled Date: <strong style="color:var(--text)">${fmtDate(overallLastScheduled)}</strong>
        </div>
      </div>
      <button class="btn btn-primary btn-sm" id="new-maint-btn"><i class="fa-solid fa-plus"></i> Schedule Maintenance</button>
    </div>
    <div id="maint-form-slot"></div>
    ${records.length === 0 ? emptyHtml("No maintenance records yet", "Click Schedule Maintenance to plan an intervention.") : ""}
    ${Object.entries(groups).map(([status, rows]) => rows.length ? `
      <div class="card mt-16">
        <div class="card-title">${status} (${rows.length})</div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Machine</th><th>Type</th><th>Scheduled</th><th>Last Scheduled</th><th>Cost</th><th>Downtime</th><th>Status</th><th></th></tr></thead>
            <tbody>
              ${rows.map(r => `
                <tr>
                  <td data-label="Machine">${escHtml(r.machine_name || r.machine_id)}</td>
                  <td data-label="Type">${escHtml(r.maintenance_type)}</td>
                  <td data-label="Scheduled">${fmtDate(r.scheduled_at)}</td>
                  <td data-label="Last Scheduled">${fmtDate(r.last_scheduled_at)}</td>
                  <td data-label="Cost">${fmtMoney(r.cost)}</td>
                  <td data-label="Downtime">${r.downtime_hours || 0}h</td>
                  <td data-label="Status"><span class="pill pill-neutral">${escHtml(r.status)}</span></td>
                  <td data-label="">
                    ${r.status !== "Completed" && r.status !== "Cancelled" ? `<button class="btn btn-secondary btn-sm" onclick="advanceStatus(${r.id}, '${r.status}')">Advance</button>` : ""}
                  </td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>
      </div>` : "").join("")}
  `;
}

function updateLastScheduledHint(){
  const sel = document.getElementById("mf-machine");
  const hint = document.getElementById("mf-last-scheduled");
  if (!sel || !hint) return;
  const last = getLastScheduledForMachine(sel.value);
  hint.textContent = last ? fmtDate(last) : "No previous scheduled date";
}

function openMaintForm(preselectMachineId = null){
  document.getElementById("maint-form-slot").innerHTML = `
    <div class="card mb-16">
      <div class="card-title">Schedule Maintenance</div>
      <div class="grid grid-2">
        <div class="form-group">
          <label>Machine</label>
          <select class="form-control" id="mf-machine">
            ${MAINT_ASSETS.map(a => `<option value="${escHtml(a.machine_id)}" ${a.machine_id === preselectMachineId ? 'selected' : ''}>${escHtml(a.name)}</option>`).join("")}
          </select>
        </div>
        <div class="form-group">
          <label>Maintenance Type</label>
          <input class="form-control" id="mf-type" placeholder="e.g. Bearing inspection">
        </div>
        <div class="form-group">
          <label>Scheduled At</label>
          <input class="form-control" type="datetime-local" id="mf-date">
        </div>
        <div class="form-group">
          <label>Last Scheduled Date</label>
          <div class="form-control" id="mf-last-scheduled" style="display:flex;align-items:center;color:var(--smoke);background:rgba(255,255,255,0.02)">—</div>
        </div>
        <div class="form-group">
          <label>Estimated Cost (₹)</label>
          <input class="form-control" type="number" id="mf-cost" value="5000">
        </div>
        <div class="form-group">
          <label>Estimated Downtime (hours)</label>
          <input class="form-control" type="number" id="mf-downtime" value="2">
        </div>
        <div class="form-group" style="grid-column:1/-1">
          <label>Notes</label>
          <input class="form-control" id="mf-notes" placeholder="Optional notes">
        </div>
      </div>
      <button class="btn btn-primary" id="mf-submit">Save</button>
      <button class="btn btn-secondary" onclick="document.getElementById('maint-form-slot').innerHTML=''">Cancel</button>
    </div>
  `;
  document.getElementById("mf-machine").addEventListener("change", updateLastScheduledHint);
  updateLastScheduledHint();
  document.getElementById("mf-submit").addEventListener("click", submitMaintForm);
}

async function submitMaintForm(){
  const payload = {
    machine_id: document.getElementById("mf-machine").value,
    maintenance_type: document.getElementById("mf-type").value || "General maintenance",
    scheduled_at: document.getElementById("mf-date").value || null,
    cost: parseFloat(document.getElementById("mf-cost").value) || 0,
    downtime_hours: parseFloat(document.getElementById("mf-downtime").value) || 0,
    notes: document.getElementById("mf-notes").value,
    status: "Scheduled",
  };
  try {
    await Api.createMaintenance(payload);
    showToast("Maintenance scheduled");
    initMaintenancePage();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function advanceStatus(id, current){
  const flow = { Recommended: "Scheduled", Scheduled: "In Progress", "In Progress": "Completed" };
  const next = flow[current];
  if (!next) return;
  try {
    await Api.updateMaintenance(id, { status: next, completed_at: next === "Completed" ? new Date().toISOString() : null });
    showToast(`Marked as ${next}`);
    initMaintenancePage();
  } catch (err) {
    showToast(err.message, "error");
  }
}
