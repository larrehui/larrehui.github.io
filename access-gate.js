(function () {
  "use strict";

  const ACCESS_CODE = "1005";
  const STORAGE_EXPIRES_KEY = "site_access_expires_at";
  const STORAGE_LAST_MIN_KEY = "site_access_last_minutes";
  const DEFAULT_MINUTES = 30;
  const PRESET_MINUTES = [5, 15, 30, 60, 120];

  let memoryExpiresAt = 0;
  let memoryLastMinutes = DEFAULT_MINUTES;
  let hostEl = null;
  let shadowRoot = null;
  let badgeHostEl = null;
  let badgeShadow = null;
  let isLockedState = false;
  let checkIntervalId = null;
  let lockTimeoutId = null;

  function readStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      window.localStorage.setItem(key, String(value));
    } catch (_) {
      // Fallback handled by in-memory state
    }
  }

  function removeStorage(key) {
    try {
      window.localStorage.removeItem(key);
    } catch (_) {
      // Ignore
    }
  }

  function getExpiresAt() {
    const raw = readStorage(STORAGE_EXPIRES_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
    return memoryExpiresAt;
  }

  function getLastMinutes() {
    const raw = readStorage(STORAGE_LAST_MIN_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
    return memoryLastMinutes;
  }

  function isUnlocked() {
    const exp = getExpiresAt();
    return Number.isFinite(exp) && exp > Date.now();
  }

  function injectCloakStyle() {
    if (document.getElementById("access-gate-cloak")) return;
    const style = document.createElement("style");
    style.id = "access-gate-cloak";
    style.textContent = [
      'html[data-access-locked="true"] {',
      "  background-color: #0a0d14 !important;",
      "  overflow: hidden !important;",
      "}",
      'html[data-access-locked="true"] body > :not(#access-gate-host) {',
      "  visibility: hidden !important;",
      "  pointer-events: none !important;",
      "  user-select: none !important;",
      "}"
    ].join("\n");
    (document.head || document.documentElement).appendChild(style);
  }

  function setCloak(locked) {
    isLockedState = locked;
    if (locked) {
      document.documentElement.setAttribute("data-access-locked", "true");
    } else {
      document.documentElement.removeAttribute("data-access-locked");
    }
  }

  // Immediately cloak before body renders if not unlocked
  injectCloakStyle();
  if (!isUnlocked()) {
    setCloak(true);
  }

  // Block stray keyboard events from reaching underlying games while locked
  function blockKeyEventIfLocked(e) {
    if (!isLockedState) return;
    if (hostEl && e.target === hostEl) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  window.addEventListener("keydown", blockKeyEventIfLocked, true);
  window.addEventListener("keyup", blockKeyEventIfLocked, true);
  window.addEventListener("keypress", blockKeyEventIfLocked, true);

  function formatRemaining(ms) {
    const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours > 0) {
      return `${hours}h ${minutes}m`;
    }
    if (minutes >= 5) {
      return `${minutes}m`;
    }
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }

  function clearTimers() {
    if (checkIntervalId !== null) {
      clearInterval(checkIntervalId);
      checkIntervalId = null;
    }
    if (lockTimeoutId !== null) {
      clearTimeout(lockTimeoutId);
      lockTimeoutId = null;
    }
  }

  function lockNow(reasonExpired) {
    clearTimers();
    memoryExpiresAt = 0;
    removeStorage(STORAGE_EXPIRES_KEY);
    setCloak(true);
    removeBadge();

    if (
      document.activeElement &&
      document.activeElement !== document.body &&
      document.activeElement !== hostEl &&
      typeof document.activeElement.blur === "function"
    ) {
      document.activeElement.blur();
    }

    ensureOverlayMounted();
    resetOverlayToStep1(reasonExpired);
  }

  function unlockForMinutes(minutes) {
    const durationMs = Math.round(minutes * 60 * 1000);
    const expiresAt = Date.now() + durationMs;
    memoryExpiresAt = expiresAt;
    memoryLastMinutes = minutes;
    writeStorage(STORAGE_EXPIRES_KEY, expiresAt);
    writeStorage(STORAGE_LAST_MIN_KEY, minutes);

    setCloak(false);
    unmountOverlay();
    ensureBadgeMounted();
    updateBadge();
    startExpirationWatcher();
  }

  function startExpirationWatcher() {
    clearTimers();
    const exp = getExpiresAt();
    const remaining = exp - Date.now();
    if (remaining <= 0) {
      lockNow(true);
      return;
    }

    const cappedDelay = Math.min(remaining + 50, 2147483647);
    lockTimeoutId = setTimeout(function () {
      if (!isUnlocked()) {
        lockNow(true);
      } else {
        startExpirationWatcher();
      }
    }, cappedDelay);

    checkIntervalId = setInterval(function () {
      if (!isUnlocked()) {
        lockNow(true);
      } else {
        updateBadge();
      }
    }, 1000);
  }

  function removeBadge() {
    if (badgeHostEl && badgeHostEl.parentNode) {
      badgeHostEl.parentNode.removeChild(badgeHostEl);
    }
    badgeHostEl = null;
    badgeShadow = null;
  }

  function ensureBadgeMounted() {
    if (!document.body || badgeHostEl) return;

    badgeHostEl = document.createElement("div");
    badgeHostEl.id = "access-gate-badge-host";
    badgeHostEl.style.cssText =
      "position:fixed;bottom:12px;right:12px;z-index:2147483646;";
    badgeShadow = badgeHostEl.attachShadow({ mode: "open" });

    badgeShadow.innerHTML = `
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        button {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 6px 10px;
          border-radius: 999px;
          border: 1px solid #2a3652;
          background: rgba(17, 22, 34, 0.88);
          color: #94a3b8;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 12px;
          font-weight: 500;
          line-height: 1;
          cursor: pointer;
          opacity: 0.7;
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
          transition: opacity 0.2s, border-color 0.2s, color 0.2s, background 0.2s;
          touch-action: manipulation;
        }
        button:hover, button:focus-visible {
          opacity: 1;
          border-color: #38bdf8;
          color: #f1f5f9;
          background: rgba(26, 34, 52, 0.96);
          outline: none;
        }
        svg {
          width: 13px;
          height: 13px;
          flex-shrink: 0;
        }
      </style>
      <button type="button" id="lock-btn" title="Click to lock site now" aria-label="Lock site now">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
        </svg>
        <span id="time-left"></span>
      </button>
    `;

    const lockBtn = badgeShadow.getElementById("lock-btn");
    lockBtn.addEventListener("click", function () {
      lockNow(false);
    });

    document.body.appendChild(badgeHostEl);
  }

  function updateBadge() {
    if (!badgeShadow) return;
    const span = badgeShadow.getElementById("time-left");
    if (!span) return;
    const remaining = getExpiresAt() - Date.now();
    span.textContent = formatRemaining(remaining);
  }

  function unmountOverlay() {
    if (hostEl && hostEl.parentNode) {
      hostEl.parentNode.removeChild(hostEl);
    }
    hostEl = null;
    shadowRoot = null;
  }

  function ensureOverlayMounted() {
    if (!document.body || hostEl) return;

    hostEl = document.createElement("div");
    hostEl.id = "access-gate-host";
    hostEl.style.cssText =
      "position:fixed;inset:0;z-index:2147483647;visibility:visible !important;pointer-events:auto !important;";
    shadowRoot = hostEl.attachShadow({ mode: "open" });

    // Prevent keystrokes inside the overlay from bubbling out to page games
    ["keydown", "keyup", "keypress"].forEach(function (evt) {
      shadowRoot.addEventListener(evt, function (e) {
        e.stopPropagation();
      });
    });

    const presetButtonsHtml = PRESET_MINUTES.map(function (m) {
      const label = m >= 60 ? `${m / 60}h` : `${m}m`;
      return `<button type="button" class="preset-btn" data-minutes="${m}">${label}</button>`;
    }).join("");

    shadowRoot.innerHTML = `
      <style>
        * {
          box-sizing: border-box;
          margin: 0;
          padding: 0;
        }
        .backdrop {
          position: fixed;
          inset: 0;
          background: radial-gradient(circle at top, #131b2e 0%, #0a0d14 65%);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: max(20px, env(safe-area-inset-top)) 16px max(20px, env(safe-area-inset-bottom));
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          color: #f1f5f9;
        }
        .card {
          width: 100%;
          max-width: 390px;
          background: #111622;
          border: 1px solid #2a3652;
          border-radius: 16px;
          padding: 28px 24px 24px;
          box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
          animation: fadeIn 0.2s ease-out;
        }
        .card.shake {
          animation: shake 0.32s ease-in-out;
        }
        @keyframes fadeIn {
          from { opacity: 0; transform: translateY(8px) scale(0.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes shake {
          0%, 100% { transform: translateX(0); }
          20% { transform: translateX(-8px); }
          40% { transform: translateX(8px); }
          60% { transform: translateX(-5px); }
          80% { transform: translateX(5px); }
        }
        .icon-wrap {
          width: 48px;
          height: 48px;
          border-radius: 12px;
          background: rgba(56, 189, 248, 0.12);
          border: 1px solid rgba(56, 189, 248, 0.3);
          color: #38bdf8;
          display: flex;
          align-items: center;
          justify-content: center;
          margin: 0 auto 16px;
        }
        .icon-wrap.success {
          background: rgba(34, 197, 94, 0.12);
          border-color: rgba(34, 197, 94, 0.35);
          color: #22c55e;
        }
        .icon-wrap svg {
          width: 24px;
          height: 24px;
        }
        h1 {
          font-size: 1.4rem;
          font-weight: 650;
          text-align: center;
          letter-spacing: -0.02em;
          margin-bottom: 6px;
        }
        .subtitle {
          font-size: 0.92rem;
          color: #94a3b8;
          text-align: center;
          line-height: 1.45;
          margin-bottom: 20px;
        }
        .notice {
          font-size: 0.82rem;
          color: #f59e0b;
          background: rgba(245, 158, 11, 0.1);
          border: 1px solid rgba(245, 158, 11, 0.3);
          border-radius: 8px;
          padding: 8px 12px;
          text-align: center;
          margin-bottom: 16px;
        }
        .field {
          position: relative;
          margin-bottom: 12px;
        }
        input[type="password"],
        input[type="text"],
        input[type="number"] {
          width: 100%;
          height: 48px;
          background: #1a2234;
          border: 1px solid #2a3652;
          border-radius: 10px;
          color: #f1f5f9;
          font-size: 1.15rem;
          padding: 0 46px 0 14px;
          outline: none;
          transition: border-color 0.2s, box-shadow 0.2s;
          -moz-appearance: textfield;
        }
        input[type="number"]::-webkit-outer-spin-button,
        input[type="number"]::-webkit-inner-spin-button {
          -webkit-appearance: none;
          margin: 0;
        }
        #code-input {
          text-align: center;
          letter-spacing: 0.3em;
          padding-left: 46px;
          font-weight: 600;
        }
        #code-input::placeholder {
          letter-spacing: normal;
          font-weight: 400;
          color: #64748b;
        }
        #minutes-input {
          padding-right: 78px;
          font-weight: 600;
        }
        input:focus {
          border-color: #38bdf8;
          box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.18);
        }
        .toggle-vis {
          position: absolute;
          right: 6px;
          top: 50%;
          transform: translateY(-50%);
          width: 36px;
          height: 36px;
          border: none;
          border-radius: 8px;
          background: transparent;
          color: #94a3b8;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          transition: color 0.15s, background 0.15s;
        }
        .toggle-vis:hover {
          color: #f1f5f9;
          background: rgba(255, 255, 255, 0.06);
        }
        .unit-label {
          position: absolute;
          right: 14px;
          top: 50%;
          transform: translateY(-50%);
          font-size: 0.88rem;
          color: #64748b;
          pointer-events: none;
        }
        .presets {
          display: grid;
          grid-template-columns: repeat(5, 1fr);
          gap: 8px;
          margin-bottom: 14px;
        }
        .preset-btn {
          height: 38px;
          border-radius: 8px;
          border: 1px solid #2a3652;
          background: #1a2234;
          color: #cbd5e1;
          font-size: 0.88rem;
          font-weight: 500;
          cursor: pointer;
          transition: border-color 0.15s, background 0.15s, color 0.15s;
          touch-action: manipulation;
        }
        .preset-btn:hover {
          border-color: #38bdf8;
          color: #f1f5f9;
        }
        .preset-btn.active {
          background: rgba(56, 189, 248, 0.16);
          border-color: #38bdf8;
          color: #38bdf8;
        }
        .error {
          min-height: 20px;
          font-size: 0.84rem;
          color: #ef4444;
          text-align: center;
          margin-bottom: 12px;
        }
        .primary-btn {
          width: 100%;
          height: 46px;
          border: none;
          border-radius: 10px;
          background: #38bdf8;
          color: #0a0d14;
          font-size: 1rem;
          font-weight: 650;
          cursor: pointer;
          transition: background 0.15s, transform 0.1s;
          touch-action: manipulation;
        }
        .primary-btn:hover {
          background: #7dd3fc;
        }
        .primary-btn:active {
          transform: scale(0.99);
        }
        .secondary-btn {
          display: block;
          margin: 12px auto 0;
          border: none;
          background: transparent;
          color: #64748b;
          font-size: 0.86rem;
          cursor: pointer;
          padding: 4px 8px;
          transition: color 0.15s;
        }
        .secondary-btn:hover {
          color: #cbd5e1;
        }
        .hidden {
          display: none !important;
        }
      </style>
      <div class="backdrop" role="dialog" aria-modal="true" aria-labelledby="gate-title">
        <div class="card" id="gate-card">
          <div id="step-code">
            <div class="icon-wrap" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
              </svg>
            </div>
            <h1 id="gate-title">Access Code</h1>
            <p class="subtitle">Enter the access code to use this site.</p>
            <div id="expired-notice" class="notice hidden">Your session expired. Please enter the access code again.</div>
            <form id="code-form" novalidate>
              <div class="field">
                <input
                  id="code-input"
                  type="password"
                  inputmode="numeric"
                  autocomplete="off"
                  placeholder="Enter code"
                  aria-label="Access code"
                />
                <button type="button" class="toggle-vis" id="toggle-vis" aria-label="Show access code" title="Show/hide code">
                  <svg id="eye-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                    <circle cx="12" cy="12" r="3"></circle>
                  </svg>
                </button>
              </div>
              <div class="error" id="code-error" role="alert"></div>
              <button type="submit" class="primary-btn">Continue</button>
            </form>
          </div>

          <div id="step-duration" class="hidden">
            <div class="icon-wrap success" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="20 6 9 17 4 12"></polyline>
              </svg>
            </div>
            <h1>Code Accepted</h1>
            <p class="subtitle">How many minutes before needing to enter the code again?</p>
            <form id="duration-form" novalidate>
              <div class="presets" id="preset-list">
                ${presetButtonsHtml}
              </div>
              <div class="field">
                <input
                  id="minutes-input"
                  type="number"
                  min="1"
                  step="any"
                  inputmode="decimal"
                  placeholder="30"
                  aria-label="Duration in minutes"
                />
                <span class="unit-label">minutes</span>
              </div>
              <div class="error" id="duration-error" role="alert"></div>
              <button type="submit" class="primary-btn">Unlock Site</button>
              <button type="button" class="secondary-btn" id="back-btn">&larr; Back</button>
            </form>
          </div>
        </div>
      </div>
    `;

    const card = shadowRoot.getElementById("gate-card");
    const stepCode = shadowRoot.getElementById("step-code");
    const stepDuration = shadowRoot.getElementById("step-duration");
    const codeForm = shadowRoot.getElementById("code-form");
    const codeInput = shadowRoot.getElementById("code-input");
    const codeError = shadowRoot.getElementById("code-error");
    const toggleVis = shadowRoot.getElementById("toggle-vis");
    const durationForm = shadowRoot.getElementById("duration-form");
    const minutesInput = shadowRoot.getElementById("minutes-input");
    const durationError = shadowRoot.getElementById("duration-error");
    const presetButtons = shadowRoot.querySelectorAll(".preset-btn");
    const backBtn = shadowRoot.getElementById("back-btn");

    function triggerShake() {
      card.classList.remove("shake");
      void card.offsetWidth;
      card.classList.add("shake");
    }

    function syncPresetHighlight(val) {
      const num = Number(val);
      presetButtons.forEach(function (btn) {
        const m = Number(btn.getAttribute("data-minutes"));
        btn.classList.toggle("active", num === m);
      });
    }

    toggleVis.addEventListener("click", function () {
      const isPassword = codeInput.type === "password";
      codeInput.type = isPassword ? "text" : "password";
      toggleVis.setAttribute(
        "aria-label",
        isPassword ? "Hide access code" : "Show access code"
      );
      codeInput.focus();
    });

    codeInput.addEventListener("input", function () {
      if (codeError.textContent) codeError.textContent = "";
    });

    codeForm.addEventListener("submit", function (e) {
      e.preventDefault();
      const entered = codeInput.value.trim();
      if (entered !== ACCESS_CODE) {
        codeError.textContent = "Incorrect access code. Please try again.";
        triggerShake();
        codeInput.select();
        codeInput.focus();
        return;
      }

      codeError.textContent = "";
      codeInput.value = "";
      stepCode.classList.add("hidden");
      stepDuration.classList.remove("hidden");

      const defaultMin = getLastMinutes();
      minutesInput.value = String(defaultMin);
      syncPresetHighlight(defaultMin);
      durationError.textContent = "";
      setTimeout(function () {
        minutesInput.focus();
        minutesInput.select();
      }, 0);
    });

    presetButtons.forEach(function (btn) {
      btn.addEventListener("click", function () {
        const mins = btn.getAttribute("data-minutes");
        minutesInput.value = mins;
        syncPresetHighlight(mins);
        durationError.textContent = "";
        minutesInput.focus();
      });
    });

    minutesInput.addEventListener("input", function () {
      syncPresetHighlight(minutesInput.value);
      if (durationError.textContent) durationError.textContent = "";
    });

    durationForm.addEventListener("submit", function (e) {
      e.preventDefault();
      const raw = minutesInput.value.trim();
      const minutes = Number(raw);
      if (!raw || !Number.isFinite(minutes) || minutes <= 0) {
        durationError.textContent =
          "Please enter a valid number of minutes greater than 0.";
        triggerShake();
        minutesInput.focus();
        return;
      }

      durationError.textContent = "";
      unlockForMinutes(minutes);
    });

    backBtn.addEventListener("click", function () {
      resetOverlayToStep1(false);
    });

    document.body.appendChild(hostEl);
  }

  function resetOverlayToStep1(showExpiredNotice) {
    if (!shadowRoot) return;
    const stepCode = shadowRoot.getElementById("step-code");
    const stepDuration = shadowRoot.getElementById("step-duration");
    const codeInput = shadowRoot.getElementById("code-input");
    const codeError = shadowRoot.getElementById("code-error");
    const expiredNotice = shadowRoot.getElementById("expired-notice");

    stepDuration.classList.add("hidden");
    stepCode.classList.remove("hidden");
    codeInput.value = "";
    codeInput.type = "password";
    codeError.textContent = "";
    expiredNotice.classList.toggle("hidden", !showExpiredNotice);

    setTimeout(function () {
      codeInput.focus();
    }, 0);
  }

  function init() {
    if (isUnlocked()) {
      setCloak(false);
      unmountOverlay();
      ensureBadgeMounted();
      updateBadge();
      startExpirationWatcher();
    } else {
      setCloak(true);
      ensureOverlayMounted();
      resetOverlayToStep1(false);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  // Re-verify on tab focus / wake from sleep
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") {
      if (!isUnlocked() && !isLockedState) {
        lockNow(true);
      } else if (isUnlocked() && isLockedState) {
        setCloak(false);
        unmountOverlay();
        ensureBadgeMounted();
        updateBadge();
        startExpirationWatcher();
      } else if (isUnlocked()) {
        updateBadge();
      }
    }
  });

  window.addEventListener("focus", function () {
    if (!isUnlocked() && !isLockedState) {
      lockNow(true);
    }
  });

  // Sync unlock/lock state across browser tabs
  window.addEventListener("storage", function (e) {
    if (e.key !== STORAGE_EXPIRES_KEY) return;
    if (isUnlocked()) {
      setCloak(false);
      unmountOverlay();
      ensureBadgeMounted();
      updateBadge();
      startExpirationWatcher();
    } else if (!isLockedState) {
      lockNow(false);
    }
  });
})();
