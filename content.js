/**
 * Stream Seeker — Content Script
 *
 * • Detects HTML5 <video> elements (including dynamically loaded ones)
 * • Injects injected.js into the page context to override site handlers
 * • Creates a floating overlay with seek / speed / replay controls
 * • Handles live-stream fallback when video.seekable is empty
 * • Keyboard: ArrowLeft / ArrowRight ±10 s (debounced, capture phase)
 * • Cross-browser: Chrome / Edge (MV3) + Firefox (MV3 ≥ 109)
 */

(function () {
  "use strict";

  // ── Cross-browser API ─────────────────────────────────────────────────────
  const api = typeof browser !== "undefined" ? browser : chrome;

  // ── Config ────────────────────────────────────────────────────────────────
  const SEEK_SECONDS   = 10;
  const AUTO_HIDE_MS   = 3000;
  const KEY_DEBOUNCE   = 150;   // ms between key repeats
  const BUFFER_MAX     = 600;   // seconds of currentTime history kept (10 min)

  // ── State ─────────────────────────────────────────────────────────────────
  let video              = null;
  let overlayEl          = null;
  let hideTimer          = null;
  let keyDebounceTimer   = null;
  let bufferInterval     = null;
  let resizeObserver     = null;
  let videoMutationObs   = null;
  let enabled            = true;
  let currentSpeed       = 1;

  // Ring buffer of {wall, videoTime} pairs for replay-last-N-seconds fallback
  const timeHistory = [];

  // ── Storage: load persisted enabled state ────────────────────────────────
  api.storage.sync.get(["enabled"], (result) => {
    enabled = result.enabled !== false;
    syncToggleButton();
  });

  // ── Messages from popup ───────────────────────────────────────────────────
  api.runtime.onMessage.addListener((msg) => {
    if (msg.type === "TOGGLE_ENABLED") {
      enabled = msg.enabled;
      syncToggleButton();
      if (!enabled && overlayEl) overlayEl.classList.remove("ss-visible");
    }
    if (msg.type === "SET_SEEK_SECONDS") {
      // Future: support configurable seek amount via popup
    }
  });

  // ── Inject injected.js into page context ─────────────────────────────────
  function injectPageScript() {
    if (document.getElementById("__stream_seeker_injected__")) return;
    const s = document.createElement("script");
    s.id  = "__stream_seeker_injected__";
    s.src = api.runtime.getURL("injected.js");
    s.onload = () => s.remove();
    (document.head || document.documentElement).appendChild(s);
  }

  // ── Key events forwarded from injected.js (page context) ─────────────────
  // injected.js fires __streamseeker_key__ before the site's handlers run.
  window.addEventListener("__streamseeker_key__", (e) => {
    handleSeekKey(e.detail.key);
  });

  // ── Capture-phase keyboard listener (extension sandbox) ──────────────────
  // Belt-and-suspenders: also intercept keys inside extension sandbox so we
  // can call e.preventDefault() from here too.
  document.addEventListener(
    "keydown",
    (e) => {
      if (!video || !enabled) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;

      const tag = document.activeElement?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea") return;
      const ce = document.activeElement?.getAttribute("contenteditable");
      if (ce === "true" || ce === "") return;

      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      handleSeekKey(e.key);
    },
    { capture: true }
  );

  function handleSeekKey(key) {
    clearTimeout(keyDebounceTimer);
    keyDebounceTimer = setTimeout(() => {
      if (key === "ArrowRight") seekVideo(SEEK_SECONDS);
      else if (key === "ArrowLeft") seekVideo(-SEEK_SECONDS);
      // Keyboard works silently — no overlay popup on keypress
    }, KEY_DEBOUNCE);
  }

  // ── Seek logic ────────────────────────────────────────────────────────────
  function seekVideo(delta) {
    if (!video || !enabled) return;

    // Prefer page-context helper so seek looks like native player action
    if (typeof window.__streamSeekerSeek === "function") {
      window.__streamSeekerSeek(delta);
      return;
    }

    // Fallback: directly manipulate from content-script context
    if (video.seekable && video.seekable.length > 0) {
      const end   = video.seekable.end(video.seekable.length - 1);
      const start = video.seekable.start(0);
      video.currentTime = Math.min(end, Math.max(start, video.currentTime + delta));
    } else {
      liveStreamFallbackSeek(delta);
    }
  }

  /**
   * Fallback for truly non-seekable live streams.
   * Going backward: pause → attempt to set currentTime → resume.
   * Going forward: resume from live edge (drop delay).
   */
  function liveStreamFallbackSeek(delta) {
    if (!video) return;
    const wasPaused = video.paused;

    if (delta < 0) {
      const target = Math.max(0, video.currentTime + delta);
      video.pause();
      try {
        video.currentTime = target;
      } catch (_) {}
      if (!wasPaused) {
        video.play().catch(() => video.play());
      }
    } else {
      // Jump to live edge
      if (video.seekable && video.seekable.length > 0) {
        video.currentTime = video.seekable.end(video.seekable.length - 1);
      }
      if (wasPaused) video.play().catch(() => {});
    }
  }

  // ── Replay last 10 s ──────────────────────────────────────────────────────
  function replayLast10s() {
    seekVideo(-SEEK_SECONDS);
  }

  // ── Playback speed ────────────────────────────────────────────────────────
  function setSpeed(rate) {
    currentSpeed = rate;
    if (typeof window.__streamSeekerSpeed === "function") {
      window.__streamSeekerSpeed(rate);
    } else if (video) {
      video.playbackRate = rate;
    }
    updateSpeedUI(rate);
  }

  function updateSpeedUI(rate) {
    const btn = overlayEl?.querySelector(".ss-speed-label");
    if (btn) btn.textContent = rate === 1 ? "1×" : `${rate}×`;
    overlayEl?.querySelectorAll(".ss-speed-option").forEach((el) => {
      el.classList.toggle("ss-active", parseFloat(el.dataset.speed) === rate);
    });
  }

  // ── Overlay ───────────────────────────────────────────────────────────────
  function createOverlay() {
    if (overlayEl) overlayEl.remove();

    overlayEl = document.createElement("div");
    overlayEl.id = "stream-seeker-overlay";
    overlayEl.setAttribute("aria-label", "Stream Seeker controls");

    overlayEl.innerHTML = `
      <div class="ss-row">
        <button class="ss-btn ss-replay"    title="Replay last 10 s">↺ 10s</button>
        <button class="ss-btn ss-backward"  title="Seek −10 s (←)">⏪ 10s</button>
        <div class="ss-speed-wrap">
          <button class="ss-btn ss-speed" title="Playback speed">
            <span class="ss-speed-label">1×</span>
          </button>
          <div class="ss-speed-menu" role="menu">
            <button class="ss-speed-option" data-speed="0.5">0.5×</button>
            <button class="ss-speed-option" data-speed="0.75">0.75×</button>
            <button class="ss-speed-option ss-active" data-speed="1">1×</button>
            <button class="ss-speed-option" data-speed="1.25">1.25×</button>
            <button class="ss-speed-option" data-speed="1.5">1.5×</button>
            <button class="ss-speed-option" data-speed="2">2×</button>
          </div>
        </div>
        <button class="ss-btn ss-forward"   title="Seek +10 s (→)">⏩ 10s</button>
        <button class="ss-btn ss-onoff"     title="Toggle extension">ON</button>
      </div>
    `;

    // Wire buttons
    q(".ss-backward").addEventListener("click", (e) => { stop(e); seekVideo(-SEEK_SECONDS); showOverlay(); });
    q(".ss-forward").addEventListener("click",  (e) => { stop(e); seekVideo(SEEK_SECONDS);  showOverlay(); });
    q(".ss-replay").addEventListener("click",   (e) => { stop(e); replayLast10s();           showOverlay(); });
    q(".ss-onoff").addEventListener("click",    (e) => { stop(e); toggleEnabled(); });

    // Speed toggle
    q(".ss-speed").addEventListener("click", (e) => {
      stop(e);
      q(".ss-speed-menu").classList.toggle("ss-open");
    });
    overlayEl.querySelectorAll(".ss-speed-option").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        stop(e);
        setSpeed(parseFloat(btn.dataset.speed));
        q(".ss-speed-menu").classList.remove("ss-open");
      });
    });

    // Close speed menu when clicking away
    document.addEventListener("click", () => {
      overlayEl?.querySelector(".ss-speed-menu")?.classList.remove("ss-open");
    });

    // Stop all propagation on the overlay itself
    overlayEl.addEventListener("click",     (e) => e.stopPropagation());
    overlayEl.addEventListener("mousedown", (e) => e.stopPropagation());
    overlayEl.addEventListener("keydown",   (e) => e.stopPropagation());

    // Hide when mouse leaves the overlay (and is not back over the video)
    overlayEl.addEventListener("mouseleave", hideOverlayIfNotHovered);

    positionOverlay();
    document.body.appendChild(overlayEl);
  }

  function q(sel) { return overlayEl.querySelector(sel); }
  function stop(e) { e.stopPropagation(); e.preventDefault(); }

  // ── Overlay positioning (fixed, above video bottom bar) ──────────────────
  function positionOverlay() {
    if (!overlayEl || !video) return;
    const r = video.getBoundingClientRect();
    if (r.width === 0) return; // video not visible yet

    overlayEl.style.left   = `${r.left + r.width / 2}px`;
    overlayEl.style.top    = `${r.bottom - 70}px`;
  }

  function showOverlay() {
    if (!overlayEl || !enabled) return;
    positionOverlay();
    overlayEl.classList.add("ss-visible");
    clearTimeout(hideTimer);
    // No auto-hide timer — overlay stays while mouse is over video, hides on mouseleave
  }

  function hideOverlayIfNotHovered() {
    // Small delay so moving from video edge onto the overlay itself doesn't flicker
    hideTimer = setTimeout(() => {
      if (!overlayEl?.matches(":hover")) {
        overlayEl?.classList.remove("ss-visible");
      }
    }, 120);
  }

  function syncToggleButton() {
    const btn = overlayEl?.querySelector(".ss-onoff");
    if (!btn) return;
    btn.textContent = enabled ? "ON" : "OFF";
    btn.classList.toggle("ss-off", !enabled);
  }

  function toggleEnabled() {
    enabled = !enabled;
    api.storage.sync.set({ enabled });
    syncToggleButton();
    if (!enabled) overlayEl?.classList.remove("ss-visible");
  }

  // ── Attach to a video element ─────────────────────────────────────────────
  function attachToVideo(vid) {
    if (video === vid) return; // already attached

    // Tear down previous
    teardown();
    video = vid;

    // Buffer history for replay fallback
    bufferInterval = setInterval(() => {
      if (!video || video.paused) return;
      timeHistory.push({ wall: Date.now(), vt: video.currentTime });
      if (timeHistory.length > BUFFER_MAX) timeHistory.shift();
    }, 1000);

    createOverlay();

    // Show overlay only while mouse is over the video; hide immediately on leave
    video.addEventListener("mouseenter", showOverlay);
    video.addEventListener("mouseleave", hideOverlayIfNotHovered);

    // Track video resize / reposition
    resizeObserver = new ResizeObserver(positionOverlay);
    resizeObserver.observe(video);
    window.addEventListener("scroll", positionOverlay, { passive: true });
    window.addEventListener("resize", positionOverlay, { passive: true });

    // Watch for video being replaced (SPA navigation, ad-switch, etc.)
    videoMutationObs = new MutationObserver(() => {
      if (!document.contains(video)) {
        // Current video was removed — find the new one
        const newVid = document.querySelector("video");
        if (newVid) attachToVideo(newVid);
        else teardown();
      }
    });
    videoMutationObs.observe(document.body, { childList: true, subtree: true });
  }

  function teardown() {
    clearInterval(bufferInterval);
    bufferInterval = null;
    resizeObserver?.disconnect();
    resizeObserver = null;
    videoMutationObs?.disconnect();
    videoMutationObs = null;
    overlayEl?.remove();
    overlayEl = null;
    timeHistory.length = 0;
    if (video) {
      video.removeEventListener("mouseenter", showOverlay);
      video.removeEventListener("mouseleave", hideOverlayIfNotHovered);
      video = null;
    }
  }

  // ── MutationObserver: discover video on initial / dynamic load ────────────
  function observeForVideo() {
    const tryAttach = () => {
      const vid = document.querySelector("video");
      if (vid) attachToVideo(vid);
    };

    tryAttach();

    const obs = new MutationObserver(tryAttach);
    obs.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  // ── Bootstrap ─────────────────────────────────────────────────────────────
  function init() {
    injectPageScript();
    observeForVideo();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
