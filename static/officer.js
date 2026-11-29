/* Officer dashboard: table, filters, map, and real actions (status, assign a team, note for the citizen).
   Refreshes every 5 seconds, but never while the officer is typing or choosing. */
(() => {
  const $ = (id) => document.getElementById(id);
  const COLORS = { high: "#c62828", medium: "#d98200", low: "#1b7f3b" };
  const STATUSES = ["New", "In progress", "Resolved"];
  let rows = [];
  let map = null;
  let layer = null;
  let fitted = false;

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function toast(text) {
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1800);
  }

  function filtered() {
    const f = { category: $("f-cat").value, urgency: $("f-urg").value, lang: $("f-lang").value, status: $("f-status").value };
    return rows.filter((c) => Object.entries(f).every(([k, v]) => !v || c[k] === v));
  }

  function renderStats() {
    $("s-total").textContent = rows.length;
    $("s-high").textContent = rows.filter((c) => c.urgency === "high" && c.status !== "Resolved").length;
    $("s-new").textContent = rows.filter((c) => c.status === "New").length;
    $("s-done").textContent = rows.filter((c) => c.status === "Resolved").length;
  }

  function locationCell(c) {
    if (c.location_quality === "approximate") {
      const km = c.accuracy ? ` (±${Math.round(c.accuracy / 1000)} km)` : "";
      return `<span class="muted">Approximate only${km}</span>${c.landmark ? `<br>Near: ${esc(c.landmark)}` : ""}`;
    }
    if (c.lat == null || c.lng == null) {
      return `<span class="muted">No GPS</span>${c.landmark ? `<br>Near: ${esc(c.landmark)}` : ""}`;
    }
    const acc = c.accuracy ? ` (±${Math.round(c.accuracy)} m)` : "";
    return `<a class="maplink" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${c.lat},${c.lng}">Open in Maps${acc}</a>` +
      (c.landmark ? `<br>Near: ${esc(c.landmark)}` : "");
  }

  function actionCell(c) {
    const buttons = [];
    if (c.status === "New") buttons.push(`<button class="btn go" data-act="start" data-id="${c.id}">Start work</button>`);
    if (c.status !== "Resolved") buttons.push(`<button class="btn done" data-act="resolve" data-id="${c.id}">Mark resolved</button>`);
    if (c.status === "Resolved") buttons.push(`<button class="btn" data-act="reopen" data-id="${c.id}">Reopen</button>`);
    return `<div class="act">${buttons.join("")}
      <select data-field="status" data-id="${c.id}">${STATUSES.map((s) => `<option ${s === c.status ? "selected" : ""}>${s}</option>`).join("")}</select></div>`;
  }

  function renderTable(list) {
    $("rows").innerHTML = list.map((c) => `
      <tr class="${c.status === "Resolved" ? "resolved" : ""}">
        <td><b>${c.id}</b></td>
        <td>${esc(c.category)}</td>
        <td>${esc(c.summary_en)}${c.duplicates ? `<span class="dup">+${c.duplicates} similar within 100 m</span>` : ""}</td>
        <td class="orig">${esc(c.text)}</td>
        <td>${esc(c.lang)}</td>
        <td><span class="badge ${esc(c.urgency)}">${esc(c.urgency)}</span></td>
        <td>${locationCell(c)}</td>
        <td>${new Date(c.created).toLocaleString()}</td>
        <td>${actionCell(c)}</td>
        <td><input class="row-input" data-field="assigned_to" data-id="${c.id}" value="${esc(c.assigned_to)}" placeholder="Team or person"></td>
        <td><div class="note-row"><input class="row-input" data-field="note" data-id="${c.id}" value="${esc(c.note)}" placeholder="Message the citizen will hear">
          <button class="btn" data-act="note" data-id="${c.id}">Save</button></div></td>
      </tr>`).join("");
  }

  function renderMap(list) {
    if (typeof L === "undefined") return; // offline: the table still works
    if (!map) {
      $("map").innerHTML = "";
      map = L.map("map").setView([23.2599, 77.4126], 12);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap contributors" }).addTo(map);
      layer = L.layerGroup().addTo(map);
    }
    layer.clearLayers();
    const pts = [];
    list.filter((c) => c.lat != null && c.lng != null).forEach((c) => {
      pts.push([c.lat, c.lng]);
      L.circleMarker([c.lat, c.lng], { radius: 9, color: "#fff", weight: 2, fillColor: COLORS[c.urgency], fillOpacity: 0.95 })
        .bindPopup(`<b>#${c.id}</b> ${esc(c.summary_en)}<br>${esc(c.status)}`).addTo(layer);
    });
    if (pts.length && !fitted) { map.fitBounds(pts, { padding: [30, 30] }); fitted = true; }
  }

  function render() {
    const list = filtered();
    renderStats();
    renderTable(list);
    renderMap(list);
  }

  async function load(force) {
    try {
      const res = await fetch("/api/complaints");
      rows = await res.json();
      const tag = document.activeElement ? document.activeElement.tagName : "";
      if (force || (tag !== "INPUT" && tag !== "SELECT")) render();
    } catch (e) { console.error(e); }
  }

  async function update(id, body, message) {
    const res = await fetch(`/api/complaints/${id}/status`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    toast(res.ok ? message : "Could not save. Try again.");
    if (document.activeElement) document.activeElement.blur();
    load(true);
  }

  const fieldValue = (id, field) => document.querySelector(`[data-id="${id}"][data-field="${field}"]`).value;

  $("rows").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]");
    if (!b) return;
    const id = b.dataset.id;
    if (b.dataset.act === "start") update(id, { status: "In progress" }, `#${id} is in progress`);
    if (b.dataset.act === "resolve") update(id, { status: "Resolved" }, `#${id} marked resolved`);
    if (b.dataset.act === "reopen") update(id, { status: "New" }, `#${id} reopened`);
    if (b.dataset.act === "note") update(id, { note: fieldValue(id, "note") }, `Note saved for #${id}`);
  });

  $("rows").addEventListener("change", (e) => {
    const f = e.target.dataset.field;
    const id = e.target.dataset.id;
    if (f === "status") update(id, { status: e.target.value }, `#${id} is now ${e.target.value}`);
    if (f === "assigned_to") update(id, { assigned_to: e.target.value }, `Assigned #${id}`);
  });

  ["f-cat", "f-urg", "f-lang", "f-status"].forEach((id) => $(id).addEventListener("change", render));

  load(true);
  setInterval(load, 5000);
})();
