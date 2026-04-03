# live-stream-seeker

A cross-browser extension (Chrome, Edge, Firefox) that adds ⏪ / ⏩ seek controls to live streaming players that normally disable rewind.

## Features
- **Keyboard shortcuts** — `←` seek back 10s, `→` seek forward 10s
- **Floating overlay** — ⏪ 10s, ⏩ 10s, ↺ Replay, Speed control (0.5×–2×)
- **Live stream fallback** — works even when `video.seekable` is empty
- **Auto-hide overlay** after 3 seconds
- **Toggle ON/OFF** from the popup or overlay button
- **MutationObserver** — re-attaches controls when video reloads (SPA navigation, ads)

## Supported Browsers
| Browser | Manifest |
|---------|----------|
| Chrome  | MV3 |
| Edge    | MV3 |
| Firefox | MV3 (≥ 109) |

## Works On
JioHotstar · YouTube · Amazon Prime Video · Disney+ · and any site with an HTML5 `<video>` element.

## Installation (Load Unpacked)

### Chrome / Edge
1. Go to `chrome://extensions` (or `edge://extensions`)
2. Enable **Developer mode**
3. Click **Load unpacked** → select this folder

### Firefox
1. Go to `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on** → select `manifest.json`

## File Structure
```
├── manifest.json     # MV3 manifest (Chrome/Edge/Firefox)
├── background.js     # Service worker — relays popup ↔ content messages
├── content.js        # Video detection, overlay, keyboard controls, seek logic
├── injected.js       # Page-context script — overrides site key handlers
├── overlay.css       # Floating control bar styles
├── popup.html        # Toolbar popup UI
├── popup.js          # Popup logic (toggle, seek amount setting)
└── icons/            # 16 / 48 / 128 px extension icons
```

## Keyboard Shortcuts
| Key | Action |
|-----|--------|
| `←` | Seek back 10 seconds |
| `→` | Seek forward 10 seconds |

## License
MIT
