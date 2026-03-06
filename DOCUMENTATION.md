# Passport Slot Monitor — Technical Documentation

## Architecture

### Two-Component System

**Chrome Extension (The Monitor)**
- Runs continuously in Chrome browser
- Opens multiple browser tabs for different passport centers
- Checks for available slots with smart intervals (45s - 5min)
- Detects Cloudflare challenges and waiting queues
- Sends slot data to local Node.js server via HTTP

**Node.js Telegram Bot (The Notifier)**
- Runs on localhost:3000
- Receives slot notifications from extension
- Manages user subscriptions and payments
- Sends Telegram alerts to subscribers
- SQLite database for persistence

### Communication Flow

```
Extension → HTTP POST → Node.js API → Database → Telegram Bot → Users
```

---

## Core Components

### Chrome Extension

**Background Service Worker (`background.js`)**
- Central controller for the extension
- Manages browser tabs (opens, closes, monitors lifecycle)
- Implements check cycle logic with smart intervals
- Handles state persistence via `chrome.storage.session`
- Communicates with admin via Telegram
- Rotates through centers to maximize coverage

**Content Script (`content.js`)**
- Runs on each passport center webpage
- Detects Cloudflare challenges and waiting queues
- Triggers API calls by selecting service dropdown
- Monitors queue status and reports when cleared
- Filters out phantom slots (past dates)

**Injected Script (`injected.js`)**
- Injected into page context (runs as page code, not extension code)
- Hooks into browser's `fetch`/`XHR` APIs
- Intercepts API responses from the passport center
- Extracts slot availability data
- Sends data back to content script via `postMessage`

**Centers Data (`centers.js`)**
- Contains all 16 abroad passport centers
- Used by both extension and bot (duplicated)

### Node.js Bot

**Entry Point (`index.js`)**
- Initializes bot and Express HTTP server
- Handles graceful shutdown
- Runs subscription reminder system

**Bot Logic (`bot.js`)**
- Telegram commands: `/start`, `/centers`, `/pay`, `/status`, `/help`
- Interactive center selection with inline keyboards
- Telegram Stars payment processing
- Admin commands for stats and management

**Notification Handler (`notify.js`)**
- HTTP endpoints for extension communication
- Receives slot notifications, looks up subscribers
- Sends Telegram alerts with priority (lifetime users first)
- Live slot status API

**Database (`db.js`)**
- SQLite via `better-sqlite3`
- Users, subscriptions, notification history, slot history

---

## Smart Monitoring

### Adaptive Check Intervals

Based on minute-of-hour (slots typically drop at :00):

| Time Window | Interval | Reason |
|-------------|----------|--------|
| :00 - :20 | 1 min | Slots just dropped |
| :20 - :40 | 5 min | Unlikely new slots |
| :40 - :50 | 3 min | Warming up |
| :50 - :00 | 1 min | About to drop |

### Tab Management

- **5 permanent tabs**: Always monitoring priority centers
- **3 rotating tabs**: Cycle through remaining centers
- Automatic respawn on tab death (rate-limited to prevent infinite loops)
- Queue-aware: never reloads tabs in Cloudflare waiting room

### Cloudflare Handling

**Challenge Detection** (requires manual intervention):
- Turnstile iframe
- Challenge form elements
- "Verify you are human" text

**Queue Detection** (handled automatically):
- "Waiting Room" / "додано до черги" text
- `#waitTime` element
- Never refreshes queued tabs
- Monitors every 30s until queue clears

---

## Database Schema

### Users
| Column | Type | Description |
|--------|------|-------------|
| `telegram_id` | INTEGER | Unique user identifier |
| `username` | TEXT | Telegram username |
| `first_name` | TEXT | User's first name |
| `centers` | TEXT | JSON array of selected center IDs |
| `paid_until` | INTEGER | Unix timestamp of subscription expiry |
| `lifetime` | INTEGER | 1 = lifetime subscription |
| `is_freebie` | INTEGER | 1 = promotional user |

### Notifications
| Column | Type | Description |
|--------|------|-------------|
| `telegram_id` | INTEGER | User who received notification |
| `center` | TEXT | Center ID |
| `slots` | INTEGER | Number of slots found |
| `sent_at` | INTEGER | Timestamp |

### Slot History
| Column | Type | Description |
|--------|------|-------------|
| `center` | TEXT | Center ID |
| `slots` | INTEGER | Slots found |
| `days_data` | TEXT | JSON array of dates with counts |
| `found_at` | INTEGER | Detection timestamp |

---

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/slots` | Slot notification from extension |
| POST | `/api/slots-gone` | Slots disappeared notification |
| POST | `/api/slot-update` | Extension reports current status |
| GET | `/api/live-slots` | Get current slot status |
| GET | `/api/stats` | Business statistics |
| POST | `/api/extension/health` | Extension health updates |
| POST | `/api/admin/notify` | Admin notifications |
| GET | `/health` | Health check |

---

## Slot Detection Flow

1. Extension navigates to center URL
2. Waits 8 seconds for page load
3. Content script checks for Cloudflare/queue
4. If clear, triggers API call via service dropdown
5. Injected script intercepts API response
6. Content script parses and filters slots
7. If slots found → message to background script
8. Background script POSTs to Node.js API
9. Node.js looks up subscribers → sends Telegram alerts
10. Database saves notification and slot history

---

## Extension Permissions

| Permission | Reason |
|------------|--------|
| `tabs` | Manage browser tabs |
| `storage` | Persist state across SW restarts |
| `scripting` | Inject content scripts |
| `alarms` | Schedule check cycles |
| Host: `*.pasport.org.ua` | Access passport center sites |
| Host: `localhost:3000` | Communicate with bot server |
