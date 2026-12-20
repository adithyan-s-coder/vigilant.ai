let SETTINGS_ASSETS = [];

async function initSettingsPage(){
  const el = document.getElementById("page-content");
  el.innerHTML = loadingHtml("Loading settings...");
  try {
    const [user, assets] = await Promise.all([Api.getUserProfile(), Api.assets()]);
    SETTINGS_ASSETS = assets;
    const firstId = assets.length ? assets[0].machine_id : null;
    el.innerHTML = `
      <div class="grid grid-2">
        <div class="card">
          <div class="card-title">User Profile</div>
          <div class="form-group"><label>Name</label><input class="form-control" id="u-name" value="${user.name || ''}"></div>
          <div class="form-group"><label>Email</label><input class="form-control" value="${user.email || ''}" disabled></div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
            <button class="btn btn-primary btn-sm" id="save-user-btn">Save Profile</button>
            <button class="btn btn-danger btn-sm" id="delete-acct-btn">Delete Account</button>
          </div>
          <div id="delete-acct-confirm" style="display:none;margin-top:14px;padding:12px;border:1px solid var(--cherry);border-radius:var(--radius-sm);background:rgba(200,16,46,.14)">
            <div style="font-size:12.5px;margin-bottom:10px">Delete this account permanently? Once deleted, a new user can register on the login page.</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn btn-danger btn-sm" id="confirm-delete-acct-btn">Confirm Delete</button>
              <button class="btn btn-secondary btn-sm" id="cancel-delete-acct-btn">Cancel</button>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-title">About &amp; Honesty Notice</div>
          <div style="font-size:13px;color:var(--text-secondary);line-height:1.7">
            <b>VIGILANT AI Engine</b><br>
            Don't just predict failure. Find the last safe moment to act.<br><br>
            All predictions, critical times, intervention windows, and cost comparisons are
            demonstration estimates derived from available sensor data and configured assumptions — never guarantees.
          </div>
        </div>

        ${firstId ? `
        <div class="card">
          <div class="flex-between mb-16">
            <div class="card-title" style="margin-bottom:0">Machine Threshold Settings</div>
            <select class="form-control settings-machine-select" id="set-machine-th">
              ${assets.map(a => `<option value="${a.machine_id}">${a.name}</option>`).join("")}
            </select>
          </div>
          <div class="form-group"><label>Temperature limit (°C)</label><input class="form-control" type="number" id="t-limit"></div>
          <div class="form-group"><label>Vibration limit (mm/s)</label><input class="form-control" type="number" id="v-limit" step="0.5"></div>
          <div class="form-group"><label>Current limit (A)</label><input class="form-control" type="number" id="c-limit" step="0.5"></div>
          <div class="form-group"><label>Load limit (%)</label><input class="form-control" type="number" id="l-limit"></div>
          <div class="form-group"><label>Critical health threshold</label><input class="form-control" type="number" id="h-limit"></div>
          <button class="btn btn-primary btn-sm" id="save-th-btn">Save Thresholds &amp; Recalculate</button>
        </div>

        <div class="card">
          <div class="flex-between mb-16">
            <div class="card-title" style="margin-bottom:0">Cost Model Estimates</div>
            <select class="form-control settings-machine-select" id="set-machine-cost">
              ${assets.map(a => `<option value="${a.machine_id}">${a.name}</option>`).join("")}
            </select>
          </div>
          <div class="form-group"><label>Routine maintenance cost (₹)</label><input class="form-control" type="number" id="rm-cost"></div>
          <div class="form-group"><label>Delayed maintenance cost (₹)</label><input class="form-control" type="number" id="dm-cost"></div>
          <div class="form-group"><label>Hourly downtime cost (₹)</label><input class="form-control" type="number" id="dt-cost"></div>
          <div class="form-group"><label>Emergency repair cost (₹)</label><input class="form-control" type="number" id="er-cost"></div>
          <div class="form-group"><label>Production loss estimate (₹)</label><input class="form-control" type="number" id="pl-cost"></div>
          <button class="btn btn-primary btn-sm" id="save-cost-btn">Save Cost Model</button>
        </div>` : emptyHtml("No assets configured", "Add an asset first to configure per-machine thresholds and costs.")}
      </div>
    `;

    document.getElementById("save-user-btn").addEventListener("click", saveUser);
    document.getElementById("delete-acct-btn").addEventListener("click", () => {
      document.getElementById("delete-acct-confirm").style.display = "block";
    });
    document.getElementById("cancel-delete-acct-btn").addEventListener("click", () => {
      document.getElementById("delete-acct-confirm").style.display = "none";
    });
    document.getElementById("confirm-delete-acct-btn").addEventListener("click", deleteUserAccount);
    if (firstId){
      await loadThresholds(firstId);
      await loadCosts(firstId);
      document.getElementById("set-machine-th").addEventListener("change", (e) => loadThresholds(e.target.value));
      document.getElementById("set-machine-cost").addEventListener("change", (e) => loadCosts(e.target.value));
      document.getElementById("save-th-btn").addEventListener("click", saveThresholds);
      document.getElementById("save-cost-btn").addEventListener("click", saveCosts);
    }
  } catch (err) {
    el.innerHTML = emptyHtml("Couldn't load settings", err.message);
  }
}

async function loadThresholds(machineId){
  try {
    const t = await Api.getThresholds(machineId);
    document.getElementById("t-limit").value = t.temperature_limit;
    document.getElementById("v-limit").value = t.vibration_limit;
    document.getElementById("c-limit").value = t.current_limit;
    document.getElementById("l-limit").value = t.load_limit;
    document.getElementById("h-limit").value = t.critical_health_threshold;
  } catch (err) { showToast(err.message, "error"); }
}

async function deleteUserAccount(){
  const btn = document.getElementById("confirm-delete-acct-btn");
  btn.disabled = true; btn.textContent = "Deleting...";
  try {
    await Api.deleteAccount();
    clearSession();
    showToast("Account deleted. Redirecting to login...");
    setTimeout(() => { window.location.href = "login.html"; }, 500);
  } catch (err) {
    showToast(err.message, "error");
    btn.disabled = false; btn.textContent = "Confirm Delete";
  }
}

async function loadCosts(machineId){
  try {
    const c = await Api.getCosts(machineId);
    document.getElementById("rm-cost").value = c.routine_maintenance_cost;
    document.getElementById("dm-cost").value = c.delayed_maintenance_cost;
    document.getElementById("dt-cost").value = c.hourly_downtime_cost;
    document.getElementById("er-cost").value = c.emergency_repair_cost;
    document.getElementById("pl-cost").value = c.production_loss_per_incident;
  } catch (err) { showToast(err.message, "error"); }
}

async function deleteUserAccount(){
  const btn = document.getElementById("confirm-delete-acct-btn");
  btn.disabled = true; btn.textContent = "Deleting...";
  try {
    await Api.deleteAccount();
    clearSession();
    showToast("Account deleted. Redirecting to login...");
    setTimeout(() => { window.location.href = "login.html"; }, 500);
  } catch (err) {
    showToast(err.message, "error");
    btn.disabled = false; btn.textContent = "Confirm Delete";
  }
}

async function saveUser(){
  const name = document.getElementById("u-name").value.trim();
  if (!name){ showToast("Name cannot be empty", "error"); return; }
  try {
    const res = await Api.updateUserProfile({ name });
    setSession(getToken(), { name: res.name, email: res.email });
    const shellName = document.getElementById("shell-user-name");
    const popName = document.getElementById("acct-pop-name");
    if (shellName) shellName.textContent = res.name;
    if (popName) popName.textContent = res.name;
    showToast("User profile saved");
  } catch (err) { showToast(err.message, "error"); }
}

async function deleteUserAccount(){
  const btn = document.getElementById("confirm-delete-acct-btn");
  btn.disabled = true; btn.textContent = "Deleting...";
  try {
    await Api.deleteAccount();
    clearSession();
    showToast("Account deleted. Redirecting to login...");
    setTimeout(() => { window.location.href = "login.html"; }, 500);
  } catch (err) {
    showToast(err.message, "error");
    btn.disabled = false; btn.textContent = "Confirm Delete";
  }
}

async function saveThresholds(){
  const machineId = document.getElementById("set-machine-th").value;
  try {
    await Api.updateThresholds(machineId, {
      temperature_limit: parseFloat(document.getElementById("t-limit").value),
      vibration_limit: parseFloat(document.getElementById("v-limit").value),
      current_limit: parseFloat(document.getElementById("c-limit").value),
      load_limit: parseFloat(document.getElementById("l-limit").value),
      critical_health_threshold: parseFloat(document.getElementById("h-limit").value),
    });
    showToast(`Thresholds saved & predictions updated for ${machineId}`);
  } catch (err) { showToast(err.message, "error"); }
}

async function deleteUserAccount(){
  const btn = document.getElementById("confirm-delete-acct-btn");
  btn.disabled = true; btn.textContent = "Deleting...";
  try {
    await Api.deleteAccount();
    clearSession();
    showToast("Account deleted. Redirecting to login...");
    setTimeout(() => { window.location.href = "login.html"; }, 500);
  } catch (err) {
    showToast(err.message, "error");
    btn.disabled = false; btn.textContent = "Confirm Delete";
  }
}

async function saveCosts(){
  const machineId = document.getElementById("set-machine-cost").value;
  try {
    await Api.updateCosts(machineId, {
      routine_maintenance_cost: parseFloat(document.getElementById("rm-cost").value),
      delayed_maintenance_cost: parseFloat(document.getElementById("dm-cost").value),
      hourly_downtime_cost: parseFloat(document.getElementById("dt-cost").value),
      emergency_repair_cost: parseFloat(document.getElementById("er-cost").value),
      production_loss_per_incident: parseFloat(document.getElementById("pl-cost").value),
    });
    showToast(`Cost model saved for ${machineId}`);
  } catch (err) { showToast(err.message, "error"); }
}

async function deleteUserAccount(){
  const btn = document.getElementById("confirm-delete-acct-btn");
  btn.disabled = true; btn.textContent = "Deleting...";
  try {
    await Api.deleteAccount();
    clearSession();
    showToast("Account deleted. Redirecting to login...");
    setTimeout(() => { window.location.href = "login.html"; }, 500);
  } catch (err) {
    showToast(err.message, "error");
    btn.disabled = false; btn.textContent = "Confirm Delete";
  }
}
