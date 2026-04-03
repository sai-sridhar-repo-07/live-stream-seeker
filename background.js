/**
 * Stream Seeker — Background Service Worker (MV3)
 * Handles messages from popup to relay to content scripts.
 */

// Cross-browser API alias
const api = typeof browser !== "undefined" ? browser : chrome;

api.runtime.onInstalled.addListener(() => {
  // Set default enabled state
  api.storage.sync.set({ enabled: true, seekSeconds: 10 });
});

// Relay toggle messages from popup → active tab content script
api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "TOGGLE_ENABLED" || message.type === "SET_SEEK_SECONDS") {
    api.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]?.id) {
        api.tabs.sendMessage(tabs[0].id, message).catch(() => {});
      }
    });
  }
  return false;
});
