document.addEventListener("DOMContentLoaded", () => {
  const STORAGE_KEY = "xfilter_settings";
  const SETTINGS_SCHEMA_VERSION = 3;

  const DEFAULT_SETTINGS = {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    enabled: true,
    sensitivity: 60,
    filterMode: "dim",
    scope: "all_timelines",
    showAI: true,
    showEngagement: true,
    showBot: true,
    blockedKeywords: [],
    whitelist: [],
    stats: {
      scanned: 0,
      filtered: 0,
      session_start: Date.now()
    }
  };

  const VALID_FILTER_MODES = new Set(["hide", "dim", "label"]);
  const VALID_SCOPES = new Set(["home_only", "home_following", "all_timelines"]);

  const els = {
    enabled: document.getElementById("enabled"),
    sensitivity: document.getElementById("sensitivity"),
    sensitivityValue: document.getElementById("sensitivity-value"),
    scope: document.getElementById("scope"),
    catAI: document.getElementById("cat-ai"),
    catEngagement: document.getElementById("cat-engagement"),
    catBot: document.getElementById("cat-bot"),
    whitelist: document.getElementById("whitelist"),
    blockedKeywords: document.getElementById("blocked-keywords"),
    statScanned: document.getElementById("stat-scanned"),
    statFiltered: document.getElementById("stat-filtered"),
    modeButtons: document.querySelectorAll(".mode-btn"),
    rescanButton: document.getElementById("rescan-btn"),
    statusMessage: document.getElementById("status-message")
  };

  let currentMode = DEFAULT_SETTINGS.filterMode;
  let currentSettings = { ...DEFAULT_SETTINGS };
  let currentStats = { ...DEFAULT_SETTINGS.stats };

  function clampSensitivity(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return DEFAULT_SETTINGS.sensitivity;
    return Math.min(80, Math.max(10, Math.round(parsed)));
  }

  function normalizeWhitelist(value) {
    if (!Array.isArray(value)) return [];
    return value
      .map((entry) => String(entry || "").trim().replace(/^@/, "").toLowerCase())
      .filter((entry) => entry.length > 0);
  }

  function normalizeBlockedKeywords(value) {
    if (!Array.isArray(value)) return [];

    const output = [];
    const seen = new Set();

    for (const entry of value) {
      const normalized = String(entry || "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
      if (normalized.length < 2 || seen.has(normalized)) continue;
      seen.add(normalized);
      output.push(normalized);
    }

    return output;
  }

  function normalizeStats(stats) {
    const input = stats && typeof stats === "object" ? stats : {};
    const scanned = Number.isFinite(Number(input.scanned)) ? Number(input.scanned) : 0;
    const filtered = Number.isFinite(Number(input.filtered)) ? Number(input.filtered) : 0;
    const sessionStart = Number.isFinite(Number(input.session_start))
      ? Number(input.session_start)
      : Date.now();

    return {
      scanned: Math.max(0, Math.floor(scanned)),
      filtered: Math.max(0, Math.floor(filtered)),
      session_start: sessionStart
    };
  }

  function normalizeSettings(raw = {}) {
    const input = raw && typeof raw === "object" ? raw : {};
    const filterMode = VALID_FILTER_MODES.has(input.filterMode)
      ? input.filterMode
      : DEFAULT_SETTINGS.filterMode;

    const scope = VALID_SCOPES.has(input.scope)
      ? input.scope
      : DEFAULT_SETTINGS.scope;

    return {
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      enabled: input.enabled !== undefined ? Boolean(input.enabled) : DEFAULT_SETTINGS.enabled,
      sensitivity: clampSensitivity(input.sensitivity),
      filterMode,
      scope,
      showAI: input.showAI !== undefined ? Boolean(input.showAI) : DEFAULT_SETTINGS.showAI,
      showEngagement:
        input.showEngagement !== undefined ? Boolean(input.showEngagement) : DEFAULT_SETTINGS.showEngagement,
      showBot: input.showBot !== undefined ? Boolean(input.showBot) : DEFAULT_SETTINGS.showBot,
      blockedKeywords: normalizeBlockedKeywords(input.blockedKeywords),
      whitelist: normalizeWhitelist(input.whitelist),
      stats: normalizeStats(input.stats)
    };
  }

  function stableSerialize(value) {
    return JSON.stringify(value);
  }

  function setStatus(message, isError) {
    els.statusMessage.textContent = message;
    els.statusMessage.style.color = isError ? "#ff8a8a" : "#8ca0ad";
  }

  function updateModeButtons() {
    els.modeButtons.forEach((button) => {
      button.classList.toggle("active", button.dataset.mode === currentMode);
    });
  }

  function renderStats(stats) {
    els.statScanned.textContent = (stats.scanned || 0).toLocaleString();
    els.statFiltered.textContent = (stats.filtered || 0).toLocaleString();
  }

  function hydrateForm(settings) {
    els.enabled.checked = settings.enabled;
    els.sensitivity.value = settings.sensitivity;
    els.sensitivityValue.textContent = String(settings.sensitivity);
    els.scope.value = settings.scope;
    els.catAI.checked = settings.showAI;
    els.catEngagement.checked = settings.showEngagement;
    els.catBot.checked = settings.showBot;
    els.whitelist.value = settings.whitelist.map((handle) => "@" + handle).join(", ");
    els.blockedKeywords.value = settings.blockedKeywords.join(", ");

    currentMode = settings.filterMode;
    currentStats = settings.stats;
    currentSettings = settings;

    updateModeButtons();
    renderStats(currentStats);
  }

  function parseWhitelistInput(value) {
    return String(value || "")
      .split(",")
      .map((part) => part.trim().replace(/^@/, "").toLowerCase())
      .filter((part) => part.length > 0);
  }

  function parseBlockedKeywordsInput(value) {
    return String(value || "")
      .split(",")
      .map((part) => part.trim().toLowerCase())
      .filter((part) => part.length > 0);
  }

  function saveSettings() {
    const next = normalizeSettings({
      ...currentSettings,
      enabled: els.enabled.checked,
      sensitivity: parseInt(els.sensitivity.value, 10),
      filterMode: currentMode,
      scope: els.scope.value,
      showAI: els.catAI.checked,
      showEngagement: els.catEngagement.checked,
      showBot: els.catBot.checked,
      blockedKeywords: parseBlockedKeywordsInput(els.blockedKeywords.value),
      whitelist: parseWhitelistInput(els.whitelist.value),
      stats: currentStats
    });

    currentSettings = next;

    chrome.storage.sync.set({ [STORAGE_KEY]: next }, () => {
      if (chrome.runtime.lastError) {
        setStatus("Failed to save settings", true);
        return;
      }

      setStatus("Settings saved", false);
      requestStatus();
    });
  }

  function withActiveTab(callback) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime.lastError) {
        callback(new Error(chrome.runtime.lastError.message));
        return;
      }

      const tab = tabs && tabs[0];
      if (!tab || typeof tab.id !== "number") {
        callback(new Error("No active tab"));
        return;
      }

      callback(null, tab.id);
    });
  }

  function sendMessageToActiveTab(message, callback) {
    withActiveTab((tabErr, tabId) => {
      if (tabErr) {
        callback(tabErr);
        return;
      }

      chrome.tabs.sendMessage(tabId, message, (response) => {
        if (chrome.runtime.lastError) {
          callback(new Error(chrome.runtime.lastError.message));
          return;
        }
        callback(null, response || { ok: false });
      });
    });
  }

  function requestStatus() {
    sendMessageToActiveTab({ type: "xfilter.get_status" }, (error, response) => {
      if (error || !response || !response.ok) {
        setStatus("Open x.com and refresh extension", true);
        return;
      }

      if (response.stats) {
        currentStats = normalizeStats(response.stats);
        renderStats(currentStats);
      }

      setStatus(response.active ? "Active on this page" : "Inactive on this page", false);
    });
  }

  function requestRescan() {
    setStatus("Rescanning...", false);

    sendMessageToActiveTab({ type: "xfilter.rescan" }, (error, response) => {
      if (error || !response || !response.ok) {
        setStatus("Could not rescan this tab", true);
        return;
      }

      if (response.stats) {
        currentStats = normalizeStats(response.stats);
        renderStats(currentStats);
      }

      setStatus("Rescan requested", false);
    });
  }

  chrome.storage.sync.get(STORAGE_KEY, (result) => {
    const raw = result[STORAGE_KEY];
    const normalized = normalizeSettings(raw);
    hydrateForm(normalized);

    if (!raw || stableSerialize(raw) !== stableSerialize(normalized)) {
      chrome.storage.sync.set({ [STORAGE_KEY]: normalized });
    }

    requestStatus();
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync" || !changes[STORAGE_KEY]) return;

    const updated = normalizeSettings(changes[STORAGE_KEY].newValue);
    currentSettings = updated;
    currentStats = updated.stats;
    renderStats(currentStats);
  });

  els.enabled.addEventListener("change", saveSettings);

  els.sensitivity.addEventListener("input", () => {
    els.sensitivityValue.textContent = els.sensitivity.value;
  });

  els.sensitivity.addEventListener("change", saveSettings);
  els.scope.addEventListener("change", saveSettings);
  els.catAI.addEventListener("change", saveSettings);
  els.catEngagement.addEventListener("change", saveSettings);
  els.catBot.addEventListener("change", saveSettings);
  els.whitelist.addEventListener("blur", saveSettings);
  els.blockedKeywords.addEventListener("blur", saveSettings);

  els.modeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const mode = button.dataset.mode;
      if (!VALID_FILTER_MODES.has(mode)) return;
      currentMode = mode;
      updateModeButtons();
      saveSettings();
    });
  });

  els.rescanButton.addEventListener("click", requestRescan);

  window.setInterval(() => {
    chrome.storage.sync.get(STORAGE_KEY, (result) => {
      const normalized = normalizeSettings(result[STORAGE_KEY]);
      currentStats = normalized.stats;
      renderStats(currentStats);
    });
    requestStatus();
  }, 2500);
});
