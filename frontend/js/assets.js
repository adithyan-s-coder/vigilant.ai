let ALL_ASSETS = [];

async function initAssetsPage(){
  const el = document.getElementById("page-content");
  el.innerHTML = loadingHtml("Loading assets...");
  try {
    ALL_ASSETS = await Api.assets();
    el.innerHTML = renderAssetsPage();
    document.getElementById("new-asset-btn").addEventListener("click", openAddAssetForm);
    if (ALL_ASSETS.length){
      document.getElementById("asset-search").addEventListener("input", applyAssetFilters);
      document.getElementById("risk-filter").addEventListener("change", applyAssetFilters);
      document.getElementById("status-filter").addEventListener("change", applyAssetFilters);
      renderAssetRows([...ALL_ASSETS].sort((a,b)=>(a.health_score??100)-(b.health_score??100)));
    }
  } catch (err) {
    el.innerHTML = emptyHtml("Couldn't load assets", err.message);
  }
}

function renderAssetsPage(){
  return `
    <div class="flex-between mb-16">
      <div class="section-sub" style="margin-bottom:0">All monitored machines with estimated health, risk, and intervention windows.</div>
      <button class="btn btn-primary btn-sm" id="new-asset-btn"><i class="fa-solid fa-plus"></i> Add Asset</button>
    </div>
    <div id="asset-form-slot"></div>
    ${ALL_ASSETS.length === 0 ? emptyHtml("No assets yet", "Click Add Asset above to register your first machine.") : `
    <div class="card">
      <div class="filter-bar">
        <input class="form-control search-input" id="asset-search" placeholder="Search machines...">
        <select class="form-control filter-select" id="risk-filter">
          <option value="">All risk levels</option>
          <option>LOW</option><option>MEDIUM</option><option>HIGH</option><option>CRITICAL</option>
        </select>
        <select class="form-control filter-select" id="status-filter">
          <option value="">All statuses</option>
          <option>Stable</option><option>Mild deterioration</option><option>Gradual deterioration</option><option>Rapid deterioration</option>
        </select>
      </div>
      <div class="table-wrap">
        <table id="assets-table">
          <thead><tr><th>Machine</th><th>Health</th><th>Risk</th><th>Condition</th><th>Est. Critical Time</th><th>Est. Intervention</th></tr></thead>
          <tbody id="assets-tbody"></tbody>
        </table>
      </div>
    </div>`}
  `;
}

function openAddAssetForm(){
  document.getElementById("asset-form-slot").innerHTML = `
    <div class="card mb-16">
      <div class="card-title">Register New Machine</div>
      <div class="grid grid-3">
        <div class="form-group"><label>Machine ID</label><input class="form-control" id="af-id" placeholder="e.g. MTR-099"></div>
        <div class="form-group"><label>Name</label><input class="form-control" id="af-name" placeholder="e.g. Lathe Motor MTR-099"></div>
        <div class="form-group"><label>Type</label><input class="form-control" id="af-type" placeholder="e.g. CNC Motor"></div>
        <div class="form-group"><label>Location</label><input class="form-control" id="af-loc" placeholder="e.g. Plant Floor B"></div>
        <div class="form-group"><label>Operating Hours</label><input class="form-control" type="number" id="af-hours" value="0" min="0"></div>
      </div>
      <button class="btn btn-primary btn-sm" id="af-submit">Create Asset</button>
      <button class="btn btn-secondary btn-sm" onclick="document.getElementById('asset-form-slot').innerHTML=''">Cancel</button>
    </div>
  `;
  document.getElementById("af-submit").addEventListener("click", submitAddAssetForm);
}

async function submitAddAssetForm(){
  const btn = document.getElementById("af-submit");
  const machine_id = document.getElementById("af-id").value.trim();
  const name = document.getElementById("af-name").value.trim();
  const type = document.getElementById("af-type").value.trim();
  if (!machine_id || !name || !type){
    showToast("Machine ID, Name, and Type are required", "error");
    return;
  }
  btn.disabled = true; btn.textContent = "Creating...";
  try {
    await Api.createAsset({
      machine_id,
      name,
      type,
      location: document.getElementById("af-loc").value.trim() || null,
      operating_hours: parseFloat(document.getElementById("af-hours").value) || 0,
    });
    showToast("Asset created");
    initAssetsPage();
  } catch (err) {
    showToast(err.message, "error");
    btn.disabled = false; btn.textContent = "Create Asset";
  }
}

function applyAssetFilters(){
  const q = (document.getElementById("asset-search").value || "").toLowerCase();
  const riskF = document.getElementById("risk-filter").value;
  const statusF = document.getElementById("status-filter").value;
  const filtered = ALL_ASSETS.filter(a =>
    (a.name.toLowerCase().includes(q) || a.machine_id.toLowerCase().includes(q)) &&
    (!riskF || a.risk_level === riskF) &&
    (!statusF || a.status === statusF)
  ).sort((a,b) => (a.health_score ?? 100) - (b.health_score ?? 100));
  renderAssetRows(filtered);
}

function renderAssetRows(rows){
  const tbody = document.getElementById("assets-tbody");
  if (!tbody) return;
  if (!rows.length){
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:24px">No assets match the selected filters.</td></tr>`;
    return;
  }
  tbody.innerHTML = rows.map(a => `
    <tr class="link-row" onclick="window.location.href='asset-detail.html?id=${encodeURIComponent(a.machine_id)}'">
      <td data-label="Machine"><b>${a.name}</b><div style="font-size:11px;color:var(--text-muted)">${a.machine_id}</div></td>
      <td data-label="Health">${a.health_score != null ? Math.round(a.health_score)+'%' : '—'}</td>
      <td data-label="Risk">${a.risk_level ? `<span class="pill pill-${riskClass(a.risk_level)}">${a.risk_level}</span>` : '—'}</td>
      <td data-label="Condition">${a.status || '—'}</td>
      <td data-label="Critical Time">${fmtHours(a.critical_time_hours)}</td>
      <td data-label="Intervention">${a.intervention_start != null ? fmtHours(a.intervention_start)+' – '+fmtHours(a.intervention_end) : '—'}</td>
    </tr>`).join("");
}
