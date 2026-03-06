# 🛂 Passport Slot Monitor

A monitoring and notification system for Ukrainian passport appointment slots abroad. Built as a Chrome extension + Telegram bot combo that watches [pasport.org.ua](https://pasport.org.ua) centers 24/7 and sends instant alerts when slots appear.

## The Story

I built this fast to solve a real problem — hundreds of thousands of Ukrainians abroad can't get passport appointments because slots disappear within minutes. I tried to monetize it via Telegram Stars payments, but it didn't work out as a business. So here it is, open-sourced. Use it, learn from it, fork it.

## Architecture

```
┌─────────────────────┐          ┌─────────────────────────┐
│   Chrome Extension  │          │     Telegram Bot         │
│                     │  HTTP    │     (Node.js)            │
│  • Opens tabs for   │ ──────→ │                          │
│    passport centers  │  POST   │  • Receives slot data    │
│  • Monitors slots    │ /slots  │  • Looks up subscribers  │
│    every 45-300s     │         │  • Sends Telegram alerts │
│  • Intercepts API    │         │  • Handles payments      │
│    responses         │         │  • Manages subscriptions │
│  • Handles queues +  │         │  • SQLite database       │
│    Cloudflare        │         │                          │
└─────────────────────┘          └─────────────────────────┘
```

## Features

- **Smart monitoring** — Adaptive check intervals based on time-of-hour (slots typically drop at :00)
- **16 passport centers** — Toronto, Warsaw, Berlin, Prague, Krakow, and 11 more across EU
- **Cloudflare handling** — Detects waiting rooms, never refreshes queued tabs
- **Tab management** — 5 permanent + 3 rotating tabs, auto-respawn on death
- **Telegram payments** — Telegram Stars integration for subscriptions
- **Priority notifications** — Lifetime subscribers get notified first
- **Admin controls** — Telegram-based admin commands (status, reload, pause, kill)
- **Queue detection** — Monitors Cloudflare waiting rooms without losing position

## Quick Start

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
# Edit .env with your BOT_TOKEN and ADMIN_CHAT_ID
```

### 3. Configure the Chrome extension

Edit `passport-extension/background.js` and set:
- `ADMIN_BOT_TOKEN` — Your Telegram bot token (from @BotFather)
- `ADMIN_CHAT_ID` — Your Telegram user ID

### 4. Start the bot

```bash
npm start
```

### 5. Load the Chrome extension

1. Go to `chrome://extensions`
2. Enable **Developer Mode**
3. Click **Load unpacked** → select the `passport-extension/` folder
4. The extension will auto-open tabs and start monitoring

## Project Structure

```
src/                        # Node.js Telegram bot
├── index.js                # Entry point, subscription reminders
├── bot.js                  # Bot commands, payments, user management
├── notify.js               # HTTP API endpoints, slot notifications
├── db.js                   # SQLite database operations
└── centers.js              # Passport center data

passport-extension/         # Chrome extension (Manifest V3)
├── manifest.json           # Extension configuration
├── background.js           # Service worker — tab management, check cycles
├── content.js              # Content script — page interaction, queue detection
├── injected.js             # Injected script — API response interception
└── centers.js              # Center data (shared with bot)
```

## How It Works

1. Extension opens browser tabs for each passport center
2. Every 45-300 seconds (smart intervals): navigates tab → waits for page load → triggers service dropdown
3. Injected script hooks `fetch`/`XHR` to intercept the center's API response
4. Content script parses slot data, filters out phantom dates
5. If slots found → POST to `localhost:3000/api/slots`
6. Bot looks up paid subscribers for that center
7. Sends Telegram alerts (lifetime subscribers first, then monthly after a delay)

## Centers Monitored

| Country   | Cities                            |
|-----------|-----------------------------------|
| 🇨🇦 Canada | Toronto                           |
| 🇵🇱 Poland | Warsaw, Krakow, Gdansk, Wroclaw   |
| 🇩🇪 Germany | Berlin, Cologne, Munich           |
| 🇨🇿 Czech  | Prague                            |
| 🇸🇰 Slovakia| Bratislava                        |
| 🇪🇸 Spain  | Madrid, Barcelona, Valencia       |
| 🇮🇹 Italy  | Milan                             |
| 🇧🇬 Bulgaria| Varna                             |
| 🇲🇩 Moldova | Chisinau                          |

## Requirements

- Node.js 18+
- Chrome browser
- Telegram bot token (from [@BotFather](https://t.me/BotFather))

## Admin Commands (via Telegram)

| Command | Description |
|---------|-------------|
| `s` / `/status` | Full system status with stats |
| `c` / `/check` | Force immediate check cycle |
| `r` / `/reload` | Reload all tabs (skips queued) |
| `p` / `/pause` | Pause monitoring |
| `g` / `/go` | Resume monitoring |
| `k` / `/kill` | Kill all tabs and restart |
| `t N` / `/throttle N` | Slow down checks (N = multiplier) |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

## License

[MIT](LICENSE)
