import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = https:"//vpswkjsglbufjskqnoxj.supabase.co/functions/v1/check-reminders"
const SUPABASE_ANON_KEY = "sb_publishable_MeRJYU3mA3dXPq2V5hol-A_XmNrVdD8"

const isConfigured =
  SUPABASE_URL.startsWith("https://") &&
  !SUPABASE_URL.includes("DEINE_") &&
  !SUPABASE_ANON_KEY.includes("DEIN_");

const supabase = isConfigured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

let state = {
  meds: [],
  logsByDate: {},
  settings: {
    general_enabled: true,
    general_time: "08:00",
    ntfy_topic: ""
  },
  viewDate: new Date(),
  selectedDateStr: toDateStr(new Date())
};

function toDateStr(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseDateStr(str) {
  const [y, m, d] = str.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function normalizeTime(t) {
  if (!t) return "";
  return t.slice(0, 5);
}

async function loadAllData() {
  document.getElementById("configBanner").classList.toggle("hidden", isConfigured);
  if (!supabase) {
    renderAll();
    return;
  }

  const [{ data: meds, error: medsErr }, { data: logs, error: logsErr }, { data: settings }] =
    await Promise.all([
      supabase.from("medications").select("*").eq("active", true).order("created_at", { ascending: true }),
      supabase.from("intake_logs").select("*"),
      supabase.from("app_settings").select("*").eq("id", 1).single()
    ]);

  if (medsErr || logsErr) {
    console.error("Supabase Ladefehler:", medsErr || logsErr);
    alert("Fehler beim Laden aus Supabase. Prüfe URL, Key und Tabellen.");
    return;
  }

  state.meds = meds || [];
  state.logsByDate = {};
  for (const row of logs || []) {
    if (!state.logsByDate[row.taken_date]) state.logsByDate[row.taken_date] = {};
    state.logsByDate[row.taken_date][row.medication_id] = row.taken_at;
  }
  if (settings) {
    state.settings = {
      general_enabled: Boolean(settings.general_enabled),
      general_time: normalizeTime(settings.general_time) || "08:00",
      ntfy_topic: settings.ntfy_topic || ""
    };
  }

  renderAll();
}

function isMedDueOnDate(med, dateStr) {
  if (med.start_date && dateStr < med.start_date) return false;
  const target = parseDateStr(dateStr);

  if (med.frequency === "daily") return true;

  if (med.frequency === "every_x_days") {
    const start = parseDateStr(med.start_date || dateStr);
    const diffDays = Math.round((target - start) / 86400000);
    return diffDays >= 0 && diffDays % (Number(med.interval_days) || 1) === 0;
  }

  if (med.frequency === "weekdays") {
    const day = target.getDay();
    return Array.isArray(med.weekdays) && med.weekdays.includes(day);
  }

  if (med.frequency === "as_needed") {
    return dateStr === toDateStr(new Date()) || Boolean(state.logsByDate[dateStr]?.[med.id]);
  }

  return false;
}

function getMedsForDate(dateStr) {
  return state.meds
    .filter((m) => isMedDueOnDate(m, dateStr))
    .sort((a, b) => (normalizeTime(a.due_time) || "99:99").localeCompare(normalizeTime(b.due_time) || "99:99"));
}

function isTaken(dateStr, medId) {
  return Boolean(state.logsByDate[dateStr]?.[medId]);
}

async function toggleTaken(dateStr, medId) {
  if (!supabase) return;

  if (isTaken(dateStr, medId)) {
    const { error } = await supabase
      .from("intake_logs")
      .delete()
      .eq("medication_id", medId)
      .eq("taken_date", dateStr);
    if (error) return alert("Konnte Haken nicht entfernen.");
  } else {
    const { error } = await supabase
      .from("intake_logs")
      .insert({ medication_id: medId, taken_date: dateStr });
    if (error) return alert("Konnte Einnahme nicht speichern.");
  }

  await loadAllData();
}

function renderCalendar() {
  const grid = document.getElementById("calendarGrid");
  const label = document.getElementById("currentMonthLabel");
  grid.innerHTML = "";

  const year = state.viewDate.getFullYear();
  const month = state.viewDate.getMonth();
  label.textContent = state.viewDate.toLocaleDateString("de-DE", { month: "long", year: "numeric" });

  const firstDay = new Date(year, month, 1);
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayStr = toDateStr(new Date());

  for (let i = 0; i < startOffset; i++) {
    const empty = document.createElement("div");
    empty.className = "day-cell empty";
    grid.appendChild(empty);
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const dueMeds = getMedsForDate(dateStr).filter((m) => m.frequency !== "as_needed");
    const takenCount = dueMeds.filter((m) => isTaken(dateStr, m.id)).length;

    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "day-cell";
    if (dateStr === todayStr) cell.classList.add("today");
    if (dateStr === state.selectedDateStr) cell.classList.add("selected");

    let dotHtml = "";
    if (dueMeds.length > 0) {
      if (takenCount === dueMeds.length) dotHtml = `<span class="dot dot-done"></span>`;
      else if (takenCount > 0) dotHtml = `<span class="dot dot-partial"></span>`;
      else if (dateStr <= todayStr) dotHtml = `<span class="dot dot-open"></span>`;
    }

    cell.innerHTML = `<span>${d}</span><div class="day-dots">${dotHtml}</div>`;
    cell.addEventListener("click", () => {
      state.selectedDateStr = dateStr;
      renderAll();
    });
    grid.appendChild(cell);
  }
}

function renderDailyList() {
  const title = document.getElementById("selectedDateTitle");
  const badge = document.getElementById("dayProgressBadge");
  const list = document.getElementById("dailyMedList");

  const dateObj = parseDateStr(state.selectedDateStr);
  title.textContent = dateObj.toLocaleDateString("de-DE", {
    weekday: "long", day: "2-digit", month: "long"
  });

  const meds = getMedsForDate(state.selectedDateStr);
  const scheduled = meds.filter((m) => m.frequency !== "as_needed");
  const takenScheduled = scheduled.filter((m) => isTaken(state.selectedDateStr, m.id));
  badge.textContent = `${takenScheduled.length} / ${scheduled.length} genommen`;

  list.innerHTML = "";
  if (meds.length === 0) {
    list.innerHTML = `<p style="color:var(--muted);margin:0;">Für diesen Tag sind keine Medikamente geplant.</p>`;
    return;
  }

  meds.forEach((med) => {
    const taken = isTaken(state.selectedDateStr, med.id);
    const takenAt = state.logsByDate[state.selectedDateStr]?.[med.id];
    const takenTime = takenAt
      ? new Date(takenAt).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })
      : "";
    const dueTime = normalizeTime(med.due_time);

    const item = document.createElement("div");
    item.className = `med-item ${taken ? "taken" : ""}`;
    item.innerHTML = `
      <div class="med-info">
        <h4>${escapeHtml(med.name)} <small style="font-weight:500;color:var(--muted)">(${escapeHtml(med.dosage)})</small></h4>
        <div class="med-meta">
          ${dueTime ? `<span class="tag">⏰ ${dueTime} Uhr</span>` : ""}
          ${med.notes ? `<span class="tag tag-note">ℹ️ ${escapeHtml(med.notes)}</span>` : ""}
          ${taken ? `<span style="color:var(--done);font-weight:600;">✓ Genommen (${takenTime})</span>` : ""}
        </div>
      </div>
      <button class="check-btn" title="Als genommen markieren">${taken ? "✓" : ""}</button>
    `;
    item.querySelector(".check-btn").addEventListener("click", () => toggleTaken(state.selectedDateStr, med.id));
    list.appendChild(item);
  });
}

function renderAllMeds() {
  const container = document.getElementById("allMedsList");
  container.innerHTML = "";

  if (state.meds.length === 0) {
    container.innerHTML = `<p style="color:var(--muted);margin:0;">Noch keine Medikamente angelegt. Klicke oben auf „+ Medikament“.</p>`;
    return;
  }

  const freqMap = {
    daily: "Täglich",
    every_x_days: "Alle X Tage",
    weekdays: "Bestimmte Wochentage",
    as_needed: "Bei Bedarf"
  };

  state.meds.forEach((med) => {
    const dueTime = normalizeTime(med.due_time);
    const freqLabel = med.frequency === "every_x_days"
      ? `Alle ${med.interval_days || 2} Tage`
      : (freqMap[med.frequency] || med.frequency);

    const item = document.createElement("div");
    item.className = "med-item";
    item.innerHTML = `
      <div class="med-info">
        <h4>${escapeHtml(med.name)} – ${escapeHtml(med.dosage)}</h4>
        <div class="med-meta">
          <span>${freqLabel}</span>
          ${dueTime ? `<span>• ${dueTime} Uhr</span>` : ""}
          ${med.notes ? `<span>• ${escapeHtml(med.notes)}</span>` : ""}
        </div>
      </div>
      <div style="display:flex;gap:6px;">
        <button class="btn btn-icon btn-edit">✎</button>
        <button class="btn btn-danger btn-del">✕</button>
      </div>
    `;
    item.querySelector(".btn-edit").addEventListener("click", () => openMedModal(med));
    item.querySelector(".btn-del").addEventListener("click", async () => {
      if (!supabase) return;
      if (confirm(`"${med.name}" wirklich löschen?`)) {
        await supabase.from("medications").delete().eq("id", med.id);
        await loadAllData();
      }
    });
    container.appendChild(item);
  });
}

function renderAll() {
  renderCalendar();
  renderDailyList();
  renderAllMeds();
}

const medModal = document.getElementById("medModal");
const medForm = document.getElementById("medForm");

function openMedModal(med = null) {
  document.getElementById("medModalTitle").textContent = med ? "Medikament bearbeiten" : "Neues Medikament";
  document.getElementById("medId").value = med ? med.id : "";
  document.getElementById("medName").value = med ? med.name : "";
  document.getElementById("medDosage").value = med ? med.dosage : "";
  document.getElementById("medFrequency").value = med ? med.frequency : "daily";
  document.getElementById("medIntervalDays").value = med?.interval_days || 14;
  document.getElementById("medStartDate").value = med?.start_date || toDateStr(new Date());
  document.getElementById("medTime").value = med ? normalizeTime(med.due_time) : "";
  document.getElementById("medNotes").value = med?.notes || "";
  document.getElementById("medNotifyMode").value = med?.notify_mode || "general";
  document.getElementById("medNotifyOffset").value = med?.notify_offset_minutes || 0;

  const checks = document.querySelectorAll("#weekdaysGroup input[type='checkbox']");
  checks.forEach((cb) => {
    cb.checked = med?.weekdays ? med.weekdays.includes(Number(cb.value)) : ["1", "2", "3", "4", "5"].includes(cb.value);
  });

  updateFrequencyVisibility();
  medModal.showModal();
}

function updateFrequencyVisibility() {
  const freq = document.getElementById("medFrequency").value;
  document.getElementById("intervalGroup").classList.toggle("hidden", freq !== "every_x_days");
  document.getElementById("weekdaysGroup").classList.toggle("hidden", freq !== "weekdays");
}

document.getElementById("medFrequency").addEventListener("change", updateFrequencyVisibility);
document.getElementById("btnAddMed").addEventListener("click", () => openMedModal());
document.getElementById("closeMedModal").addEventListener("click", () => medModal.close());
document.getElementById("cancelMedModal").addEventListener("click", () => medModal.close());

medForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!supabase) return alert("Bitte zuerst Supabase in app.js konfigurieren.");

  const existingId = document.getElementById("medId").value;
  const weekdays = Array.from(document.querySelectorAll("#weekdaysGroup input:checked")).map((cb) => Number(cb.value));
  const timeVal = document.getElementById("medTime").value;

  const payload = {
    name: document.getElementById("medName").value.trim(),
    dosage: document.getElementById("medDosage").value.trim(),
    frequency: document.getElementById("medFrequency").value,
    interval_days: Number(document.getElementById("medIntervalDays").value) || 14,
    weekdays,
    start_date: document.getElementById("medStartDate").value,
    due_time: timeVal ? `${timeVal}:00` : null,
    notes: document.getElementById("medNotes").value.trim() || null,
    notify_mode: document.getElementById("medNotifyMode").value,
    notify_offset_minutes: Number(document.getElementById("medNotifyOffset").value) || 0,
    active: true
  };

  const query = existingId
    ? supabase.from("medications").update(payload).eq("id", existingId)
    : supabase.from("medications").insert(payload);

  const { error } = await query;
  if (error) return alert("Speichern fehlgeschlagen: " + error.message);

  medModal.close();
  await loadAllData();
});

const notifyModal = document.getElementById("notifyModal");
document.getElementById("btnNotifySettings").addEventListener("click", () => {
  document.getElementById("generalNotifyEnabled").checked = state.settings.general_enabled;
  document.getElementById("generalNotifyTime").value = state.settings.general_time;
  document.getElementById("ntfyTopic").value = state.settings.ntfy_topic || "";
  notifyModal.showModal();
});
document.getElementById("closeNotifyModal").addEventListener("click", () => notifyModal.close());

document.getElementById("notifyForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!supabase) return alert("Bitte zuerst Supabase in app.js konfigurieren.");

  const newSettings = {
    general_enabled: document.getElementById("generalNotifyEnabled").checked,
    general_time: `${document.getElementById("generalNotifyTime").value}:00`,
    ntfy_topic: document.getElementById("ntfyTopic").value.trim()
  };

  const { error } = await supabase.from("app_settings").update(newSettings).eq("id", 1);
  if (error) return alert("Einstellungen konnten nicht gespeichert werden.");

  notifyModal.close();
  await loadAllData();
});

document.getElementById("btnTestNotify").addEventListener("click", async () => {
  const topic = document.getElementById("ntfyTopic").value.trim() || state.settings.ntfy_topic;
  if (!topic) return alert("Bitte zuerst ein ntfy.sh Topic eintragen.");

  await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
    method: "POST",
    headers: { Title: "MediPlan Test", Priority: "high" },
    body: "Push-Verbindung zum iPhone funktioniert!"
  });
  alert("Test-Push gesendet.");
});

document.getElementById("prevMonth").addEventListener("click", () => {
  state.viewDate = new Date(state.viewDate.getFullYear(), state.viewDate.getMonth() - 1, 1);
  renderCalendar();
});
document.getElementById("nextMonth").addEventListener("click", () => {
  state.viewDate = new Date(state.viewDate.getFullYear(), state.viewDate.getMonth() + 1, 1);
  renderCalendar();
});

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (s) => ({
    "&": "&", "<": "<", ">": ">", '"': """, "'": "'"
  }[s]));
}

loadAllData();
