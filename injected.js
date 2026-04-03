/**
 * Stream Seeker — Page-context Injected Script
 *
 * Runs inside the PAGE's JS context (not extension sandbox) so it can
 * intercept and suppress the site's own keyboard handlers before they fire.
 *
 * Communication with content.js uses CustomEvents on window.
 */

(function () {
  "use strict";

  // ── Override site keyboard handlers ──────────────────────────────────────
  // Capture-phase listener installed BEFORE the page's own listeners.
  // We only intercept ArrowLeft / ArrowRight and tell content.js to act.
  window.addEventListener(
    "keydown",
    function (e) {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;

      // Check that we are not in a text-input context
      const tag = document.activeElement && document.activeElement.tagName.toLowerCase();
      if (tag === "input" || tag === "textarea") return;
      const ce = document.activeElement && document.activeElement.getAttribute("contenteditable");
      if (ce === "true" || ce === "") return;

      // Suppress the site's default seek / scroll
      e.stopImmediatePropagation();
      // NOTE: we do NOT call e.preventDefault() here — content.js already
      // does so from the extension sandbox; calling it twice is harmless
      // but we leave it for content.js to decide UX behaviour.

      // Notify content.js
      window.dispatchEvent(
        new CustomEvent("__streamseeker_key__", {
          detail: { key: e.key, timeStamp: e.timeStamp },
        })
      );
    },
    true /* capture — runs before site handlers */
  );

  // ── Expose a stable seek helper on window ────────────────────────────────
  // content.js can call window.__streamSeekerSeek(delta) for any seek
  // that must originate from page context (some sites check event origin).
  window.__streamSeekerSeek = function (delta) {
    const video = document.querySelector("video");
    if (!video) return;

    if (video.seekable && video.seekable.length > 0) {
      const end = video.seekable.end(video.seekable.length - 1);
      const start = video.seekable.start(0);
      video.currentTime = Math.min(end, Math.max(start, video.currentTime + delta));
    } else {
      // Best-effort on truly non-seekable streams
      try {
        const target = Math.max(0, video.currentTime + delta);
        const wasPaused = video.paused;
        video.pause();
        video.currentTime = target;
        if (!wasPaused) {
          video.play().catch(() => {
            video.play();
          });
        }
      } catch (_) {}
    }
  };

  window.__streamSeekerSpeed = function (rate) {
    const video = document.querySelector("video");
    if (video) video.playbackRate = rate;
  };

  // Signal to content.js that injected.js is ready
  window.dispatchEvent(new CustomEvent("__streamseeker_ready__"));
})();
