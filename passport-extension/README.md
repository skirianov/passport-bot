# Passport Extension

Chrome extension that monitors Ukrainian passport centers for available slots.

## Install

1. Open `chrome://extensions`
2. Enable "Developer mode"
3. Click "Load unpacked"
4. Select this folder

## What It Does

- Opens 5 tabs for top centers (Toronto, Warsaw, Berlin, Prague, Krakow)
- Every 45 seconds: reloads each tab → waits → checks for slots
- If Cloudflare queue detected → waits, doesn't refresh
- If slots found → POSTs to `localhost:3000/api/slots`
- Sends admin notifications to Telegram

## Files

- `manifest.json` - Extension config
- `background.js` - Main brain, manages tabs and check cycles
- `content.js` - Runs on each page, detects queue, triggers API
- `injected.js` - Hooks fetch/XHR to intercept slot data
- `centers.js` - Center URLs and info

## Config

Edit `background.js` CONFIG section:

```javascript
const CONFIG = {
  ADMIN_BOT_TOKEN: 'your-bot-token',
  ADMIN_CHAT_ID: 'your-chat-id',
  API_URL: 'http://localhost:3000/api/slots',
  TARGET_CENTERS: ['toronto', 'warszawa', 'berlin', 'prague', 'krakow'],
  CHECK_INTERVAL: 45 * 1000,
};
```
