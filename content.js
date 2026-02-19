/**
 * X Feed Filter — Content Script
 * Reliable scanning + filtering for X/Twitter timelines.
 */
(() => {
  "use strict";

  const STORAGE_KEY = "xfilter_settings";
  const SETTINGS_SCHEMA_VERSION = 3;
  const PRIMARY_SELECTOR = 'article[data-testid="tweet"]';
  const FALLBACK_SELECTOR = 'article[role="article"]';
  const SCAN_INTERVAL_MS = 2000;

  const ATTR_SCORE = "data-xfilter-score";
  const ATTR_CATEGORY = "data-xfilter-category";
  const ATTR_ACTIVE = "data-xfilter-active";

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

  let settings = normalizeSettings();
  let settingsRevision = 0;
  let detectorWarningLogged = false;
  let statsSaveTimer = null;
  let scanIntervalHandle = null;
  let urlWatchHandle = null;
  let blockedKeywordRules = [];

  const candidateQueue = new Set();
  const elementState = new WeakMap();
  let queueDrainScheduled = false;
  let observer = null;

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

  function behaviorSignature(input) {
    return stableSerialize({
      enabled: input.enabled,
      sensitivity: input.sensitivity,
      filterMode: input.filterMode,
      scope: input.scope,
      showAI: input.showAI,
      showEngagement: input.showEngagement,
      showBot: input.showBot,
      blockedKeywords: input.blockedKeywords,
      whitelist: input.whitelist
    });
  }

  function scoreThresholdFromSensitivity(sensitivity) {
    const parsed = Number(sensitivity);
    const safeValue = Number.isFinite(parsed) ? parsed : DEFAULT_SETTINGS.sensitivity;
    const threshold = Math.round(66 - safeValue * 0.7);
    return Math.min(60, Math.max(10, threshold));
  }

  function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function compileBlockedKeywords(keywords) {
    return (keywords || []).map((keyword) => {
      const hasWhitespace = /\s/.test(keyword);
      return {
        keyword,
        regex: hasWhitespace ? null : new RegExp("\\b" + escapeRegExp(keyword) + "\\b", "i")
      };
    });
  }

  function updateDerivedSettings() {
    blockedKeywordRules = compileBlockedKeywords(settings.blockedKeywords);
  }

  function saveSettingsSoon() {
    if (statsSaveTimer) return;
    statsSaveTimer = window.setTimeout(() => {
      statsSaveTimer = null;
      chrome.storage.sync.set({ [STORAGE_KEY]: settings });
    }, 400);
  }

  function loadSettings() {
    chrome.storage.sync.get(STORAGE_KEY, (result) => {
      const raw = result[STORAGE_KEY];
      const normalized = normalizeSettings(raw);
      const shouldPersist = !raw || stableSerialize(raw) !== stableSerialize(normalized);

      settings = normalized;
      updateDerivedSettings();
      settingsRevision += 1;

      if (shouldPersist) {
        chrome.storage.sync.set({ [STORAGE_KEY]: settings });
      }

      triggerFullRescan();
    });
  }

  function isFollowingTabSelected() {
    const selectedTab = document.querySelector('[role="tab"][aria-selected="true"]');
    if (!selectedTab) return false;
    const tabText = (selectedTab.textContent || "").toLowerCase();
    return tabText.includes("following");
  }

  function shouldRunOnCurrentPage() {
    if (!settings.enabled) return false;

    if (settings.scope === "all_timelines") {
      return true;
    }

    if (window.location.pathname !== "/home") {
      return false;
    }

    if (settings.scope === "home_only") {
      return true;
    }

    if (settings.scope === "home_following") {
      return isFollowingTabSelected();
    }

    return true;
  }

  function hasPermalink(candidate) {
    const link = candidate.querySelector('a[href*="/status/"]');
    if (!link) return false;
    const href = link.getAttribute("href") || "";
    return /\/status\/\d+/.test(href);
  }

  function hasTweetMeta(candidate) {
    return Boolean(
      candidate.querySelector('[data-testid="User-Name"]') ||
        candidate.querySelector('a[href*="/status/"] time')
    );
  }

  function hasTweetBody(candidate) {
    return Boolean(candidate.querySelector('[data-testid="tweetText"], div[lang]'));
  }

  function isLikelyTweetCard(candidate) {
    return hasPermalink(candidate) && hasTweetMeta(candidate) && hasTweetBody(candidate);
  }

  function isTweetCandidate(node) {
    if (!(node instanceof Element)) return false;
    if (node.matches(PRIMARY_SELECTOR)) {
      return hasPermalink(node) || hasTweetBody(node);
    }
    if (node.matches(FALLBACK_SELECTOR)) {
      return isLikelyTweetCard(node);
    }
    return false;
  }

  function collectCandidatesFromNode(node) {
    if (!(node instanceof Element)) return [];

    const collected = new Set();

    if (node.matches(PRIMARY_SELECTOR) || node.matches(FALLBACK_SELECTOR)) {
      collected.add(node);
    }

    node.querySelectorAll(PRIMARY_SELECTOR).forEach((candidate) => {
      collected.add(candidate);
    });

    node.querySelectorAll(FALLBACK_SELECTOR).forEach((candidate) => {
      collected.add(candidate);
    });

    return Array.from(collected).filter((candidate) => isTweetCandidate(candidate));
  }

  function enqueueCandidate(candidate) {
    if (!candidate || !candidate.isConnected || !isTweetCandidate(candidate)) return;
    candidateQueue.add(candidate);
    scheduleQueueDrain();
  }

  function enqueueFromNode(node) {
    const candidates = collectCandidatesFromNode(node);
    candidates.forEach((candidate) => enqueueCandidate(candidate));
  }

  function enqueueAllCandidates() {
    if (!document.body) return;
    enqueueFromNode(document.body);
  }

  function scheduleQueueDrain() {
    if (queueDrainScheduled) return;
    queueDrainScheduled = true;

    const runner = () => {
      queueDrainScheduled = false;
      drainQueue();
    };

    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(runner, { timeout: 300 });
      return;
    }

    window.setTimeout(runner, 50);
  }

  function drainQueue() {
    if (candidateQueue.size === 0) return;

    const startedAt = performance.now();
    const timeBudgetMs = 12;
    const snapshot = Array.from(candidateQueue);

    for (const candidate of snapshot) {
      candidateQueue.delete(candidate);
      if (candidate && candidate.isConnected) {
        processCandidate(candidate);
      }
      if (performance.now() - startedAt >= timeBudgetMs) {
        break;
      }
    }

    if (candidateQueue.size > 0) {
      scheduleQueueDrain();
    }
  }

  function normalizeTextForFingerprint(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500);
  }

  function extractText(candidate) {
    const direct = candidate.querySelector('[data-testid="tweetText"]');
    if (direct) {
      const value = (direct.innerText || direct.textContent || "").trim();
      if (value.length > 0) return value;
    }

    const fallbackSegments = Array.from(candidate.querySelectorAll("div[lang]"))
      .map((node) => (node.innerText || node.textContent || "").trim())
      .filter(Boolean);

    const deduped = [];
    const seen = new Set();
    for (const segment of fallbackSegments) {
      if (seen.has(segment)) continue;
      seen.add(segment);
      deduped.push(segment);
    }

    return deduped.join(" ").trim();
  }

  function extractStatusId(candidate) {
    const link = candidate.querySelector('a[href*="/status/"]');
    if (!link) return "";

    const href = link.getAttribute("href") || "";
    const match = href.match(/\/status\/(\d+)/);
    return match ? match[1] : "";
  }

  function extractHandle(candidate) {
    const link = candidate.querySelector('a[href*="/status/"]');
    if (link) {
      const href = link.getAttribute("href") || "";
      const statusMatch = href.match(/^\/([^/]+)\/status\//);
      if (statusMatch && statusMatch[1]) {
        return statusMatch[1].toLowerCase();
      }
    }

    for (const anchor of candidate.querySelectorAll('a[role="link"]')) {
      const href = anchor.getAttribute("href");
      if (href && href.startsWith("/") && !href.includes("/status/")) {
        const handle = href.slice(1).toLowerCase();
        if (handle && !handle.includes("/")) return handle;
      }
    }

    return "";
  }

  function getElementState(candidate) {
    let state = elementState.get(candidate);
    if (!state) {
      state = {
        fingerprint: "",
        revision: -1,
        dismissedFingerprint: ""
      };
      elementState.set(candidate, state);
    }
    return state;
  }

  function removeLabel(candidate) {
    const label = candidate.querySelector(".xfilter-label");
    if (label) label.remove();
  }

  function removeStub(candidate) {
    const stub = candidate.querySelector(".xfilter-stub");
    if (stub) stub.remove();
  }

  function clearPresentation(candidate) {
    candidate.classList.remove("xfilter-dimmed", "xfilter-collapsed", "xfilter-annotated");
    candidate.removeAttribute(ATTR_ACTIVE);
    candidate.removeAttribute(ATTR_SCORE);
    candidate.removeAttribute(ATTR_CATEGORY);
    removeLabel(candidate);
    removeStub(candidate);
  }

  function signalToReason(signal) {
    if (!signal) return "";
    if (signal.type === "keyword") return 'Keyword/topic match: "' + signal.phrase + '"';
    if (signal.type === "ai") return 'AI phrase: "' + signal.phrase + '"';
    if (signal.type === "engagement") return 'Engagement bait: "' + signal.phrase + '"';
    if (signal.type === "bot") return 'Bot-like phrase: "' + signal.phrase + '"';
    if (signal.type === "structural") return "Pattern: " + signal.name;
    if (signal.type === "heuristic") return "Heuristic: " + signal.name;
    return signal.type || "signal";
  }

  function markDismissed(candidate, state) {
    state.dismissedFingerprint = state.fingerprint;
    clearPresentation(candidate);
  }

  function addLabel(candidate, result, state) {
    removeLabel(candidate);
    candidate.classList.add("xfilter-annotated");

    const label = document.createElement("div");
    label.className = "xfilter-label";

    const badge = document.createElement("span");
    badge.className = "xfilter-label-badge xfilter-" + result.category;
    badge.textContent = result.category.toUpperCase() + " " + result.score + "/100";

    const reasons = document.createElement("span");
    reasons.className = "xfilter-label-signals";
    reasons.textContent = result.signals.slice(0, 3).map(signalToReason).filter(Boolean).join(" | ");

    const showButton = document.createElement("button");
    showButton.className = "xfilter-action";
    showButton.type = "button";
    showButton.textContent = "Show";
    showButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      markDismissed(candidate, state);
    });

    label.appendChild(badge);
    label.appendChild(reasons);
    label.appendChild(showButton);

    candidate.appendChild(label);
  }

  function addCollapsedStub(candidate, state) {
    removeStub(candidate);

    const stub = document.createElement("div");
    stub.className = "xfilter-stub";

    const text = document.createElement("span");
    text.className = "xfilter-stub-text";
    text.textContent = "Filtered post";

    const divider = document.createElement("span");
    divider.className = "xfilter-stub-divider";
    divider.textContent = "•";

    const showButton = document.createElement("button");
    showButton.className = "xfilter-action";
    showButton.type = "button";
    showButton.textContent = "Show";
    showButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      markDismissed(candidate, state);
    });

    stub.appendChild(text);
    stub.appendChild(divider);
    stub.appendChild(showButton);

    candidate.insertBefore(stub, candidate.firstChild);
    candidate.classList.add("xfilter-collapsed");
  }

  function applyPresentation(candidate, result, state) {
    clearPresentation(candidate);

    candidate.setAttribute(ATTR_ACTIVE, "1");
    candidate.setAttribute(ATTR_SCORE, String(result.score));
    candidate.setAttribute(ATTR_CATEGORY, result.category);

    if (settings.filterMode === "hide") {
      addCollapsedStub(candidate, state);
      return;
    }

    if (settings.filterMode === "dim") {
      candidate.classList.add("xfilter-dimmed");
      addLabel(candidate, result, state);
      return;
    }

    if (settings.filterMode === "label") {
      addLabel(candidate, result, state);
    }
  }

  function detectorReady() {
    return Boolean(window.XFilterDetector && typeof window.XFilterDetector.scorePost === "function");
  }

  function queueRetry(candidate) {
    window.setTimeout(() => {
      if (candidate && candidate.isConnected) {
        enqueueCandidate(candidate);
      }
    }, 350);
  }

  function shouldApplyFilter(result) {
    const hits = result.categoryHits || {
      ai: Boolean(result.aiPhraseCount),
      engagement: Boolean(result.engagementCount),
      bot: Boolean(result.botCount)
    };

    const enabledHit =
      (settings.showAI && Boolean(hits.ai)) ||
      (settings.showEngagement && Boolean(hits.engagement)) ||
      (settings.showBot && Boolean(hits.bot));
    const structuralHit = Boolean(hits.structural) || Boolean(hits.heuristic);
    const threshold = scoreThresholdFromSensitivity(settings.sensitivity);

    return result.score >= threshold && (enabledHit || structuralHit);
  }

  function findBlockedKeyword(text) {
    const normalizedText = String(text || "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
    if (!normalizedText || blockedKeywordRules.length === 0) return "";

    for (const rule of blockedKeywordRules) {
      if (rule.regex) {
        if (rule.regex.test(normalizedText)) return rule.keyword;
        continue;
      }
      if (normalizedText.includes(rule.keyword)) return rule.keyword;
    }

    return "";
  }

  function processCandidate(candidate) {
    const state = getElementState(candidate);

    if (!shouldRunOnCurrentPage()) {
      clearPresentation(candidate);
      state.revision = settingsRevision;
      return;
    }

    const text = extractText(candidate);
    if (!text || text.length < 10) {
      clearPresentation(candidate);
      return;
    }

    const statusId = extractStatusId(candidate);
    const fingerprint = statusId + "|" + normalizeTextForFingerprint(text);

    if (state.fingerprint === fingerprint && state.revision === settingsRevision) {
      return;
    }

    if (state.fingerprint !== fingerprint) {
      clearPresentation(candidate);
      state.dismissedFingerprint = "";
    }

    state.fingerprint = fingerprint;
    state.revision = settingsRevision;

    if (state.dismissedFingerprint && state.dismissedFingerprint === fingerprint) {
      clearPresentation(candidate);
      return;
    }

    const handle = extractHandle(candidate);
    if (handle && settings.whitelist.includes(handle)) {
      clearPresentation(candidate);
      candidate.setAttribute(ATTR_CATEGORY, "whitelisted");
      candidate.setAttribute(ATTR_SCORE, "0");
      return;
    }

    const blockedKeyword = findBlockedKeyword(text);
    if (blockedKeyword) {
      settings.stats.scanned += 1;
      settings.stats.filtered += 1;
      applyPresentation(
        candidate,
        {
          score: 100,
          category: "blocked",
          signals: [{ type: "keyword", phrase: blockedKeyword, weight: 100 }],
          categoryHits: { ai: false, engagement: false, bot: false, structural: false, heuristic: false }
        },
        state
      );
      if (settings.stats.scanned % 10 === 0) {
        saveSettingsSoon();
      }
      return;
    }

    if (!detectorReady()) {
      if (!detectorWarningLogged) {
        detectorWarningLogged = true;
        console.warn("[X Feed Filter] detector unavailable, retrying...");
      }
      queueRetry(candidate);
      return;
    }

    detectorWarningLogged = false;

    let result;
    try {
      result = window.XFilterDetector.scorePost(text, {
        isReply: Boolean(candidate.querySelector('[data-testid="socialContext"]'))
      });
    } catch (error) {
      console.error("[X Feed Filter] detector error", error);
      queueRetry(candidate);
      return;
    }

    if (!result || typeof result.score !== "number") {
      return;
    }

    settings.stats.scanned += 1;

    if (shouldApplyFilter(result)) {
      settings.stats.filtered += 1;
      applyPresentation(candidate, result, state);
    } else {
      clearPresentation(candidate);
    }

    if (settings.stats.scanned % 10 === 0) {
      saveSettingsSoon();
    }
  }

  function triggerFullRescan() {
    settingsRevision += 1;
    enqueueAllCandidates();
  }

  function handleStorageChange(changes, areaName) {
    if (areaName !== "sync" || !changes[STORAGE_KEY]) return;

    const previousBehavior = behaviorSignature(settings);
    const next = normalizeSettings(changes[STORAGE_KEY].newValue);
    const nextBehavior = behaviorSignature(next);

    settings = next;
    updateDerivedSettings();

    if (previousBehavior !== nextBehavior) {
      triggerFullRescan();
    }
  }

  function setupStorageSync() {
    chrome.storage.onChanged.addListener(handleStorageChange);
  }

  function setupMessageHandlers() {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== "object") return;

      if (message.type === "xfilter.rescan") {
        triggerFullRescan();
        sendResponse({ ok: true, active: shouldRunOnCurrentPage(), stats: settings.stats });
        return;
      }

      if (message.type === "xfilter.get_status") {
        sendResponse({ ok: true, active: shouldRunOnCurrentPage(), stats: settings.stats });
      }
    });
  }

  function setupObserverWhenReady() {
    const ensureObserver = () => {
      if (!document.body) {
        window.setTimeout(ensureObserver, 50);
        return;
      }

      observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          for (const node of mutation.addedNodes) {
            if (node.nodeType !== Node.ELEMENT_NODE) continue;
            enqueueFromNode(node);
          }
        }
      });

      observer.observe(document.body, { childList: true, subtree: true });
      enqueueAllCandidates();
    };

    ensureObserver();
  }

  function setupSafetyRescans() {
    if (scanIntervalHandle) {
      window.clearInterval(scanIntervalHandle);
    }

    scanIntervalHandle = window.setInterval(() => {
      enqueueAllCandidates();
    }, SCAN_INTERVAL_MS);
  }

  function setupUrlWatch() {
    let lastUrl = window.location.href;

    if (urlWatchHandle) {
      window.clearInterval(urlWatchHandle);
    }

    urlWatchHandle = window.setInterval(() => {
      const currentUrl = window.location.href;
      if (currentUrl !== lastUrl) {
        lastUrl = currentUrl;
        triggerFullRescan();
      }
    }, 500);
  }

  function init() {
    updateDerivedSettings();
    loadSettings();
    setupStorageSync();
    setupMessageHandlers();
    setupObserverWhenReady();
    setupSafetyRescans();
    setupUrlWatch();
  }

  init();
})();
