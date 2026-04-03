/**
 * Stream Seeker — Popup Script
 */

const api = typeof browser !== "undefined" ? browser : chrome;

const toggleEl  = document.getElementById("enabled-toggle");
const labelEl   = document.getElementById("toggle-label");
const seekInput = document.getElementById("seek-seconds");

// ── Load persisted state ───────────────────────────────────────────────────
api.storage.sync.get(["enabled", "seekSeconds"], (result) => {
  const en = result.enabled !== false;
  toggleEl.checked  = en;
  labelEl.textContent = en ? "ON" : "OFF";

  if (result.seekSeconds) seekInput.value = result.seekSeconds;
});

// ── Toggle enabled ─────────────────────────────────────────────────────────
toggleEl.addEventListener("change", () => {
  const enabled = toggleEl.checked;
  labelEl.textContent = enabled ? "ON" : "OFF";
  api.storage.sync.set({ enabled });

  // Relay to active tab's content script
  api.runtime.sendMessage({ type: "TOGGLE_ENABLED", enabled });
});

// ── Seek seconds ───────────────────────────────────────────────────────────
seekInput.addEventListener("change", () => {
  const val = Math.max(1, Math.min(60, parseInt(seekInput.value, 10) || 10));
  seekInput.value = val;
  api.storage.sync.set({ seekSeconds: val });
  api.runtime.sendMessage({ type: "SET_SEEK_SECONDS", seconds: val });
});
