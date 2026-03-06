import { CENTERS, getCenter } from './centers.js';

// ============================================================================
// CONFIG
// ============================================================================

const CONFIG = {
  // ⚠️ SET THESE before using the extension
  // Get bot token from @BotFather on Telegram
  // Get your chat ID from @userinfobot on Telegram
  ADMIN_BOT_TOKEN: '',
  ADMIN_CHAT_ID: '',
  API_URL: 'http://localhost:3000/api/slots',

  // PERMANENT tabs - always open (highest demand)
  PERMANENT_CENTERS: ['toronto', 'warszawa', 'berlin', 'prague', 'krakow'],

  // ROTATING centers - cycle through these in 3 tabs (all remaining abroad)
  ROTATING_CENTERS: [
    'gdansk', 'wroclaw',              // Poland
    'cologne', 'munich',              // Germany
    'bratislava',                     // Slovakia
    'madrid', 'barcelona', 'valencia', // Spain
    'milan',                          // Italy
    'varna',                          // Bulgaria
    'chisinau',                       // Moldova
  ],
  ROTATING_TAB_COUNT: 3,

  PAGE_LOAD_WAIT: 8 * 1000,
  BETWEEN_TABS: 2 * 1000,
  HEARTBEAT_INTERVAL: 60, // Once per hour (not 10 min - alert fatigue)
  MAX_RESPAWNS: 3,        // Max respawns per center per 10 min
};

// Smart check intervals based on minute of hour
function getCheckInterval() {
  const minute = new Date().getMinutes();
  let baseInterval;

  // :00-:20 - INTENSE (slots just dropped at :00)
  if (minute >= 0 && minute < 20) {
    baseInterval = 1 * 60 * 1000; // 1 min
  }
  // :20-:40 - CALM (unlikely new slots)
  else if (minute >= 20 && minute < 40) {
    baseInterval = 5 * 60 * 1000; // 5 min
  }
  // :40-:50 - WARMING UP (preparing for :00)
  else if (minute >= 40 && minute < 50) {
    baseInterval = 3 * 60 * 1000; // 3 min
  }
  // :50-:00 - INTENSE (slots about to drop at :00)
  else {
    baseInterval = 1 * 60 * 1000; // 1 min
  }

  // Apply throttle multiplier (for rate limit / hotspot survival)
  const throttle = state.throttle || 1;
  return baseInterval * throttle;
}

// ============================================================================
// STATE - PERSISTED IN chrome.storage.session (survives SW restart)
// ============================================================================

// In-memory cache (loaded from storage on wake)
let state = {
  tabs: {},           // tabId -> { centerId, lastCheck, inQueue, isRotating }
  initialized: false,
  initializing: false,
  running: false,
  paused: false,
  stats: { checks: 0, slots: 0, errors: 0 },
  startTime: Date.now(),
  tgOffset: 0,
  lastError: null,
  rotatingIndex: 0,
  lastSlots: {},        // centerId -> last known slot count (to detect CHANGES)
  throttle: 1,          // Multiplier for check intervals (1 = normal, 2 = 2x slower)
  respawnCounts: {},    // centerId -> { count, firstRespawn } (prevent infinite loops)
};

// Save state to chrome.storage.session (RAM, survives SW death)
async function saveState() {
  try {
    await chrome.storage.session.set({ state });
  } catch (e) {
    console.error('Failed to save state:', e);
  }
}

// Load state from storage (called on SW wake)
async function loadState() {
  try {
    const data = await chrome.storage.session.get('state');
    if (data.state) {
      state = { ...state, ...data.state };
      log(`State restored: ${Object.keys(state.tabs).length} tabs`);
      return true;
    }
  } catch (e) {
    console.error('Failed to load state:', e);
  }
  return false;
}

// ============================================================================
// LOGGING
// ============================================================================

const log = (msg, data = null) => {
  const time = new Date().toLocaleTimeString('en-CA', { hour12: false });
  if (data) {
    console.log(`[${time}] ${msg}`, data);
  } else {
    console.log(`[${time}] ${msg}`);
  }
};

// ============================================================================
// TELEGRAM - Send messages
// ============================================================================

async function tg(text, silent = true) {
  if (!CONFIG.ADMIN_BOT_TOKEN || !CONFIG.ADMIN_CHAT_ID) return;

  try {
    await fetch(`https://api.telegram.org/bot${CONFIG.ADMIN_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: CONFIG.ADMIN_CHAT_ID,
        text,
        disable_notification: silent,
        parse_mode: 'HTML',
      }),
    });
  } catch (e) {
    log('TG send error:', e.message);
  }
}

// ============================================================================
// TELEGRAM - Long polling for commands
// ============================================================================

async function pollTelegram() {
  log('Starting Telegram polling...');

  const poll = async () => {
    try {
      const url = `https://api.telegram.org/bot${CONFIG.ADMIN_BOT_TOKEN}/getUpdates?offset=${state.tgOffset}&timeout=25`;
      const response = await fetch(url);

      if (!response.ok) {
        setTimeout(poll, 5000);
        return;
      }

      const data = await response.json();
      if (!data.ok) {
        setTimeout(poll, 5000);
        return;
      }

      for (const update of data.result || []) {
        state.tgOffset = update.update_id + 1;
        await saveState(); // Persist offset

        if (update.message?.text && String(update.message.chat.id) === CONFIG.ADMIN_CHAT_ID) {
          await handleCommand(update.message.text.trim().toLowerCase());
        }
      }

      poll();
    } catch (e) {
      log('TG poll error:', e.message);
      setTimeout(poll, 5000);
    }
  };

  poll();
}

// ============================================================================
// COMMAND HANDLER
// ============================================================================

async function handleCommand(text) {
  log(`Command: ${text}`);

  if (text === '/status' || text === 'status' || text === 's') {
    await cmdStatus();
  } else if (text === '/check' || text === 'check' || text === 'c') {
    await cmdCheck();
  } else if (text === '/reload' || text === 'reload' || text === 'r') {
    await cmdReload();
  } else if (text === '/pause' || text === 'pause' || text === 'p') {
    await cmdPause();
  } else if (text === '/resume' || text === 'resume' || text === '/go' || text === 'go' || text === 'g') {
    await cmdResume();
  } else if (text === '/kill' || text === 'kill' || text === 'k') {
    await cmdKill();
  } else if (text === '/ping' || text === 'ping') {
    await tg('pong');
  } else if (text.startsWith('/throttle') || text.startsWith('throttle') || text.startsWith('t ')) {
    await cmdThrottle(text);
  } else if (text === '/help' || text === 'help' || text === 'h' || text === '?') {
    await cmdHelp();
  }
}

async function cmdThrottle(text) {
  const parts = text.split(' ');
  const val = parseFloat(parts[1]);

  if (!isNaN(val) && val > 0) {
    state.throttle = val;
    await saveState();

    // Reset the alarm immediately to apply new speed
    await chrome.alarms.clear('cycle');
    scheduleNextCycle();

    const newInterval = getCheckInterval() / 60000;
    await tg(`🐢 <b>THROTTLE: ${val}x</b>\n\nIntervals now ${newInterval.toFixed(1)} min\n\n${val > 1 ? '⚠️ Running slower to avoid bans' : '✅ Normal speed'}`);
  } else {
    const currentInterval = getCheckInterval() / 60000;
    await tg(`🐢 <b>THROTTLE: ${state.throttle || 1}x</b>\n\nCurrent interval: ${currentInterval.toFixed(1)} min\n\nUsage:\n/throttle 2 — 2x slower\n/throttle 5 — 5x slower\n/throttle 1 — normal`);
  }
}

async function cmdStatus() {
  const uptime = Math.floor((Date.now() - state.startTime) / 60000);
  const hours = Math.floor(uptime / 60);
  const mins = uptime % 60;

  let msg = `<b>🔱 SYSTEM STATUS</b>\n\n`;

  // Business stats from Node API
  try {
    const statsRes = await fetch('http://localhost:3000/api/stats');
    if (statsRes.ok) {
      const biz = await statsRes.json();

      msg += `<b>💰 MONEY MACHINE</b>\n`;
      msg += `⭐ Revenue: ${biz.revenue.total} Stars (~$${biz.revenue.usd})\n`;
      msg += `  └ 💎 ${biz.users.lifetime} lifetime (${biz.revenue.lifetime}⭐)\n`;
      msg += `  └ ⭐ ${biz.users.monthly} monthly (${biz.revenue.monthly}⭐)\n\n`;

      msg += `<b>👥 USERS</b>\n`;
      msg += `  ✅ Active: ${biz.users.active}\n`;
      msg += `  💀 Inactive: ${biz.users.inactive}\n`;
      msg += `  👻 Never paid: ${biz.users.neverPaid}\n`;
      if (biz.users.freebies > 0) {
        msg += `  🎁 Freebies: ${biz.users.freebies}\n`;
      }
      msg += '\n';

      if (biz.topCenters && biz.topCenters.length > 0) {
        msg += `<b>🏆 Hot Centers</b>\n`;
        for (const tc of biz.topCenters) {
          const c = getCenter(tc.id);
          msg += `  ${c?.flag || ''} ${c?.name || tc.id}: ${tc.count}\n`;
        }
        msg += '\n';
      }
    }
  } catch (e) {
    msg += `<b>💰 MONEY</b>\n⚠️ Bot API offline\n\n`;
  }

  const minute = new Date().getMinutes();
  const interval = getCheckInterval() / 60000;
  const baseMode = minute < 20 || minute >= 50 ? '🔥 INTENSE' : minute < 40 ? '😴 CALM' : '⚡ WARMING';
  const throttleStr = (state.throttle || 1) > 1 ? ` 🐢${state.throttle}x` : '';
  const mode = baseMode + throttleStr;

  msg += `<b>🖥 EXTENSION</b>\n`;
  msg += `⏱ Uptime: ${hours}h ${mins}m\n`;
  msg += `${state.paused ? '⏸ PAUSED' : '▶️ RUNNING'}\n`;
  msg += `${state.running ? '🔄 Cycle in progress' : '⏳ Idle'}\n`;
  msg += `📍 :${minute.toString().padStart(2, '0')} → ${mode} (${interval}m)\n\n`;

  msg += `<b>📊 Session Stats</b>\n`;
  msg += `Checks: ${state.stats.checks}\n`;
  msg += `Slots found: ${state.stats.slots}\n`;
  msg += `Errors: ${state.stats.errors}\n\n`;

  const tabIds = Object.keys(state.tabs);
  const permanentTabs = tabIds.filter(id => !state.tabs[id].isRotating);
  const rotatingTabs = tabIds.filter(id => state.tabs[id].isRotating);

  msg += `<b>📌 Permanent (${permanentTabs.length})</b>\n`;
  for (const tabId of permanentTabs) {
    const info = state.tabs[tabId];
    const center = getCenter(info.centerId);
    const flag = center?.flag || '';
    const name = center?.name || info.centerId;
    const status = info.inQueue ? '⏳' : '✅';
    const lastCheck = info.lastCheck
      ? `${Math.floor((Date.now() - info.lastCheck) / 1000)}s`
      : '-';
    msg += `${status} ${flag} ${name} (${lastCheck})\n`;
  }

  msg += `\n<b>🔄 Rotating (${rotatingTabs.length}/${CONFIG.ROTATING_CENTERS.length})</b>\n`;
  for (const tabId of rotatingTabs) {
    const info = state.tabs[tabId];
    const center = getCenter(info.centerId);
    const flag = center?.flag || '';
    const name = center?.name || info.centerId;
    const status = info.inQueue ? '⏳' : '✅';
    const lastCheck = info.lastCheck
      ? `${Math.floor((Date.now() - info.lastCheck) / 1000)}s`
      : '-';
    msg += `${status} ${flag} ${name} (${lastCheck})\n`;
  }

  if (state.lastError) {
    msg += `\n<b>⚠️ Last Error</b>\n<code>${state.lastError}</code>`;
  }

  msg += `\n\n<b>Commands:</b> s c r p g k h`;

  await tg(msg);
}

async function cmdCheck() {
  await tg('🔍 Forcing check cycle...');
  runCycle();
}

async function cmdReload() {
  await tg('🔄 Navigating NON-QUEUE tabs...');

  let reloaded = 0;
  let skipped = 0;

  for (const tabId of Object.keys(state.tabs)) {
    const info = state.tabs[tabId];

    // NEVER reload tabs in queue!
    if (info.inQueue) {
      skipped++;
      continue;
    }

    try {
      // Navigate instead of reload to avoid form popup
      const center = getCenter(info.centerId);
      if (center) {
        await chrome.tabs.update(parseInt(tabId), { url: `${center.url}/solutions/e-queue` });
      }
      reloaded++;
    } catch (e) {
      log(`Failed to navigate ${tabId}:`, e.message);
    }
  }

  await tg(`✅ Navigated: ${reloaded}, Skipped (in queue): ${skipped}`);
}

async function cmdPause() {
  state.paused = true;
  await saveState();
  await tg('⏸ <b>PAUSED</b>\n\nSend /go to resume.');
}

async function cmdResume() {
  state.paused = false;
  await saveState();
  await tg('▶️ <b>RESUMED</b>');
  runCycle();
}

async function cmdKill() {
  await tg('💀 <b>KILLING ALL TABS...</b>');

  for (const tabId of Object.keys(state.tabs)) {
    try {
      await chrome.tabs.remove(parseInt(tabId));
    } catch (e) { }
  }

  state.tabs = {};
  state.initialized = false;
  state.running = false;
  state.stats.errors = 0;
  state.lastError = null;
  await saveState();

  await initialize();
  await tg('🔄 <b>REBORN</b>');
}

async function cmdHelp() {
  const msg = `<b>🔱 ADMIN COMMANDS</b>

<b>s</b> /status - See everything
<b>c</b> /check - Force check now
<b>r</b> /reload - Reload tabs (skips queue!)
<b>p</b> /pause - Pause monitoring
<b>g</b> /go - Resume monitoring
<b>k</b> /kill - Kill all, restart fresh
<b>t</b> /throttle N - Slow down (N=2 means 2x slower)
<b>h</b> /help - This message`;

  await tg(msg);
}

// ============================================================================
// TAB MANAGEMENT
// ============================================================================

function getCenterIdFromUrl(url) {
  if (!url) return null;
  const match = url.match(/https?:\/\/([^.]+)\.pasport\.org\.ua/);
  return match ? match[1] : null;
}

async function openTab(centerId, isRotating = false) {
  const center = getCenter(centerId);
  if (!center) return null;

  try {
    const tab = await chrome.tabs.create({
      url: `${center.url}/solutions/e-queue`,
      active: false,
    });

    state.tabs[tab.id] = {
      centerId,
      lastCheck: null,
      inQueue: false,
      isRotating,
    };
    await saveState();

    log(`Opened ${isRotating ? 'rotating' : 'permanent'} tab ${tab.id} for ${centerId}`);
    return tab;
  } catch (e) {
    log(`Failed to open ${centerId}:`, e.message);
    return null;
  }
}

async function respawnTab(centerId, isRotating = false) {
  // RATE LIMIT: Prevent infinite respawn loops (memory leaks, crashes)
  const now = Date.now();
  const TEN_MINUTES = 10 * 60 * 1000;

  if (!state.respawnCounts) state.respawnCounts = {};

  const rc = state.respawnCounts[centerId];
  if (rc) {
    // Reset counter if it's been more than 10 minutes
    if (now - rc.firstRespawn > TEN_MINUTES) {
      state.respawnCounts[centerId] = { count: 1, firstRespawn: now };
    } else {
      rc.count++;
      if (rc.count > CONFIG.MAX_RESPAWNS) {
        log(`🚨 ${centerId} respawned ${rc.count} times in 10 min - STOPPING`);
        await tg(`🚨 SOS SOS SOS 🚨\n\n<b>CRITICAL: TAB DEATH LOOP</b>\n\n${centerId} died ${rc.count} times in 10 min!\n\nPossible memory leak.\nNOT respawning.\n\nUse /kill to restart.`, false);
        return; // Don't respawn
      }
    }
  } else {
    state.respawnCounts[centerId] = { count: 1, firstRespawn: now };
  }

  log(`Respawning ${centerId} (${isRotating ? 'rotating' : 'permanent'}) [${state.respawnCounts[centerId].count}/${CONFIG.MAX_RESPAWNS}]`);
  await openTab(centerId, isRotating);
}

// ============================================================================
// INITIALIZATION
// ============================================================================

async function initialize() {
  // LOCK: Prevent double initialization
  if (state.initialized || state.initializing) {
    log('Already initialized or initializing, skip');
    return;
  }
  state.initializing = true;

  try {
    // Load existing state
    await loadState();

    // Close all existing passport tabs - fresh start
    const existingTabs = await chrome.tabs.query({ url: '*://*.pasport.org.ua/*' });
    for (const tab of existingTabs) {
      try { await chrome.tabs.remove(tab.id); } catch (e) { }
    }
    state.tabs = {};

    log('Fresh initialization...');

    // 1. Open PERMANENT tabs (5 priority centers)
    for (const centerId of CONFIG.PERMANENT_CENTERS) {
      await openTab(centerId, false); // isRotating = false
      await sleep(1000);
    }

    // 2. Open ROTATING tabs (first N from rotating list)
    const initialRotating = CONFIG.ROTATING_CENTERS.slice(0, CONFIG.ROTATING_TAB_COUNT);
    for (const centerId of initialRotating) {
      await openTab(centerId, true); // isRotating = true
      await sleep(1000);
    }
    state.rotatingIndex = CONFIG.ROTATING_TAB_COUNT;

    state.initialized = true;
    state.startTime = Date.now();
    await saveState();

    const permanentCount = CONFIG.PERMANENT_CENTERS.length;
    const rotatingCount = CONFIG.ROTATING_TAB_COUNT;
    const totalRotating = CONFIG.ROTATING_CENTERS.length;

    log(`Initialized: ${permanentCount} permanent + ${rotatingCount} rotating tabs`);

    const permanentList = CONFIG.PERMANENT_CENTERS.map(c => {
      const center = getCenter(c);
      return `📌 ${center?.flag || ''} ${center?.name || c}`;
    }).join('\n');

    const rotatingList = initialRotating.map(c => {
      const center = getCenter(c);
      return `🔄 ${center?.flag || ''} ${center?.name || c}`;
    }).join('\n');

    await tg(
      `🚀 <b>SYSTEM ONLINE</b>\n\n` +
      `<b>Permanent (${permanentCount}):</b>\n${permanentList}\n\n` +
      `<b>Rotating (${rotatingCount}/${totalRotating}):</b>\n${rotatingList}\n\n` +
      `Send /help for commands.`,
      false
    );

  } finally {
    state.initializing = false;
  }
}

// ============================================================================
// THE HAMMER - Check cycle
// ============================================================================

async function runCycle() {
  if (state.running) {
    log('Cycle already running');
    return;
  }

  if (state.paused) {
    log('Paused, skipping cycle');
    return;
  }

  state.running = true;
  await saveState();
  log('--- CYCLE START ---');

  const tabIds = Object.keys(state.tabs);

  for (const tabId of tabIds) {
    if (state.paused) break;

    const info = state.tabs[tabId];
    if (!info) continue;

    try {
      // CRITICAL: Skip tabs in queue - NEVER reload them!
      if (info.inQueue) {
        log(`${info.centerId} in queue, SKIP`);
        continue;
      }

      // Check tab alive
      try {
        await chrome.tabs.get(parseInt(tabId));
      } catch (e) {
        log(`Tab ${tabId} dead, respawning ${info.centerId}`);
        const wasRotating = info.isRotating;
        delete state.tabs[tabId];
        await saveState();
        await respawnTab(info.centerId, wasRotating);
        state.stats.errors++;
        await tg(`⚠️ Tab died: ${info.centerId}\nRespawned.`);
        continue;
      }

      // Navigate (not reload!) to avoid form resubmission popup
      log(`Checking ${info.centerId}...`);
      const center = getCenter(info.centerId);
      const url = center ? `${center.url}/solutions/e-queue` : null;

      if (url) {
        await chrome.tabs.update(parseInt(tabId), { url });
      } else {
        await chrome.tabs.reload(parseInt(tabId));
      }
      await sleep(CONFIG.PAGE_LOAD_WAIT);

      try {
        await chrome.tabs.sendMessage(parseInt(tabId), { type: 'CHECK' });
        info.lastCheck = Date.now();
        state.stats.checks++;
        await saveState();
      } catch (e) {
        log(`Check failed ${info.centerId}:`, e.message);
        state.stats.errors++;
        state.lastError = `${info.centerId}: ${e.message}`;
      }

      await sleep(CONFIG.BETWEEN_TABS);

    } catch (e) {
      log(`Error ${tabId}:`, e.message);
      state.stats.errors++;
      state.lastError = e.message;
    }
  }

  // After checking all tabs, ROTATE the rotating tabs to next centers
  await rotateRotatingTabs();

  state.running = false;
  await saveState();

  // Schedule next cycle with smart interval
  scheduleNextCycle();

  log('--- CYCLE END ---');
}

// Schedule next check cycle based on current time
async function scheduleNextCycle() {
  const interval = getCheckInterval();
  const minutes = Math.round(interval / 60000);
  const minute = new Date().getMinutes();

  log(`Next cycle in ${minutes}m (minute :${minute})`);

  // Clear existing and set new alarm
  await chrome.alarms.clear('cycle');
  chrome.alarms.create('cycle', { delayInMinutes: interval / 60000 });
}

// Rotate the rotating tabs to next set of centers
async function rotateRotatingTabs() {
  const rotatingTabs = Object.entries(state.tabs)
    .filter(([_, info]) => info.isRotating && !info.inQueue);

  if (rotatingTabs.length === 0) {
    log('No rotating tabs to rotate (all in queue or none exist)');
    return;
  }

  const totalRotating = CONFIG.ROTATING_CENTERS.length;

  for (const [tabId, info] of rotatingTabs) {
    // Get next center in rotation
    const nextCenterId = CONFIG.ROTATING_CENTERS[state.rotatingIndex % totalRotating];
    state.rotatingIndex = (state.rotatingIndex + 1) % totalRotating;

    // Skip if same center
    if (nextCenterId === info.centerId) continue;

    const center = getCenter(nextCenterId);
    if (!center) continue;

    log(`Rotating tab ${tabId}: ${info.centerId} → ${nextCenterId}`);

    try {
      // Navigate to new center
      await chrome.tabs.update(parseInt(tabId), { url: `${center.url}/solutions/e-queue` });

      // Update state
      info.centerId = nextCenterId;
      info.lastCheck = null;
      info.inQueue = false;
    } catch (e) {
      log(`Failed to rotate tab ${tabId}:`, e.message);
    }
  }

  await saveState();
}

// ============================================================================
// MESSAGE HANDLING FROM CONTENT SCRIPT
// ============================================================================

chrome.runtime.onMessage.addListener((msg, sender) => {
  const tabId = sender.tab?.id;
  if (!tabId) return;

  const info = state.tabs[tabId];
  if (!info) return;

  const center = getCenter(info.centerId);
  const centerName = center ? `${center.flag} ${center.name}` : info.centerId;

  switch (msg.type) {
    case 'CLOUDFLARE_CHALLENGE':
      // 🚨🚨🚨 ALARMA - MANUAL INTERVENTION REQUIRED 🚨🚨🚨
      log(`🚨 CLOUDFLARE CHALLENGE: ${info.centerId}`);
      state.stats.errors++;
      state.lastError = `CLOUDFLARE: ${info.centerId}`;
      saveState();

      // LOUD notification - NOT silent!
      // SOS keyword for phone Do Not Disturb bypass
      tg(
        `🚨 SOS SOS SOS 🚨\n\n` +
        `<b>CLOUDFLARE CAPTCHA!</b>\n\n` +
        `${centerName}\n\n` +
        `⚠️ <b>MANUAL ACTION NEEDED</b>\n\n` +
        `1. Open Chrome\n` +
        `2. Find the ${info.centerId} tab\n` +
        `3. Click the checkbox\n` +
        `4. Send /check to resume\n\n` +
        `🔗 ${msg.url || center?.url || 'Check browser'}`,
        false // NOT SILENT - MAKE NOISE
      );
      break;

    case 'QUEUE_DETECTED':
      info.inQueue = true;
      saveState(); // CRITICAL: Persist queue state!
      log(`${info.centerId} entered queue: ${msg.waitMinutes} min`);
      tg(`⏳ <b>QUEUE</b>\n${centerName}\n~${msg.waitMinutes} min wait`);
      break;

    case 'QUEUE_CLEARED':
      info.inQueue = false;
      saveState();
      log(`${info.centerId} queue cleared`);
      tg(`✅ <b>QUEUE CLEARED</b>\n${centerName}`);
      break;

    case 'SLOTS_FOUND':
      handleSlotsFound(info.centerId, msg);
      break;

    case 'NO_SLOTS':
      // Track that this center now has 0 slots
      const hadSlots = state.lastSlots[info.centerId] || 0;
      state.lastSlots[info.centerId] = 0;
      // Always report to API for live status
      reportSlotStatus(info.centerId, 0, []);
      if (hadSlots > 0) {
        log(`${info.centerId}: slots GONE (was ${hadSlots})`);
        saveState();
        // FOMO notification - slots disappeared!
        handleSlotsGone(info.centerId, hadSlots);
      } else {
        log(`${info.centerId}: 0 slots`);
      }
      break;

    case 'CHECK_ERROR':
      log(`${info.centerId} error:`, msg.error);
      state.stats.errors++;
      state.lastError = `${info.centerId}: ${msg.error}`;
      saveState();
      tg(`⚠️ <b>ERROR</b>\n${centerName}\n<code>${msg.error}</code>`);
      break;
  }
});

// Report slot status to Node API for live tracking
async function reportSlotStatus(centerId, slots, days) {
  try {
    await fetch(CONFIG.API_URL.replace('/slots', '/slot-update'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ center: centerId, slots, days }),
    });
  } catch (e) {
    // Silent fail - not critical
  }
}

async function handleSlotsGone(centerId, hadSlots) {
  const center = getCenter(centerId);
  const centerName = center ? `${center.flag} ${center.name}` : centerId;

  // Notify admin
  await tg(
    `💨 <b>SLOTS GONE</b>\n\n` +
    `${centerName}\n` +
    `${hadSlots} slots розібрали!\n\n` +
    `⏱ Хто встиг - той встиг.`
  );

  // POST to Node API for user FOMO notification
  try {
    await fetch(CONFIG.API_URL.replace('/slots', '/slots-gone'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        center: centerId,
        hadSlots,
      }),
    });
  } catch (e) {
    // Ignore - endpoint might not exist yet
  }
}

async function handleSlotsFound(centerId, msg) {
  const previousSlots = state.lastSlots[centerId] || 0;
  const currentSlots = msg.slots;
  const days = msg.days || [];

  // Update last known slots
  state.lastSlots[centerId] = currentSlots;
  await saveState();

  // Always report to API for live status
  reportSlotStatus(centerId, currentSlots, days);

  // NO CHANGE = NO SPAM
  if (currentSlots === previousSlots) {
    log(`${centerId}: ${currentSlots} slots (unchanged)`);
    return;
  }

  // SLOTS DROPPED TO ZERO = just log, don't notify
  if (currentSlots === 0) {
    log(`${centerId}: slots gone (was ${previousSlots})`);
    return;
  }

  // NEW SLOTS or CHANGE - this is what we care about!
  log(`🎯 SLOTS CHANGED: ${centerId} - ${previousSlots} → ${currentSlots}`);
  state.stats.slots++;

  const center = getCenter(centerId);
  const centerName = center ? `${center.flag} ${center.name}` : centerId;

  // POST to Node API - it handles user notification
  try {
    const response = await fetch(CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        center: centerId,
        slots: currentSlots,
        days: msg.days || [],
        url: center?.url,
      }),
    });

    if (!response.ok) {
      log('API error:', response.status);
      state.stats.errors++;
    }
  } catch (e) {
    log('API failed:', e.message);
    state.stats.errors++;
  }

  // Admin notification
  const daysText = msg.days?.map(d => `📅 ${d.date}: ${d.slots}`).join('\n') || '';
  const changeText = previousSlots > 0 ? `(was ${previousSlots})` : '(NEW!)';

  await tg(
    `🚨🚨🚨 <b>SLOTS ${previousSlots === 0 ? 'FOUND' : 'CHANGED'}!</b> 🚨🚨🚨\n\n` +
    `${centerName}\n` +
    `<b>${currentSlots} SLOTS</b> ${changeText}\n\n` +
    `${daysText}\n\n` +
    `<a href="${center?.url}/solutions/e-queue">🔗 BOOK NOW</a>`,
    false
  );
}

// ============================================================================
// TAB LIFECYCLE
// ============================================================================

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const info = state.tabs[tabId];
  if (info) {
    log(`Tab closed: ${info.centerId} (${info.isRotating ? 'rotating' : 'permanent'})`);
    delete state.tabs[tabId];
    await saveState();
    await respawnTab(info.centerId, info.isRotating);
    tg(`⚠️ Tab closed: ${info.centerId}\nRespawning...`);
  }
});

// ============================================================================
// ALARMS
// ============================================================================

chrome.alarms.onAlarm.addListener(async (alarm) => {
  // Always restore state first when waking up
  await loadState();

  if (alarm.name === 'cycle') {
    runCycle();
  } else if (alarm.name === 'heartbeat') {
    sendHeartbeat();
  }
});

async function sendHeartbeat() {
  if (state.paused) return;

  // Only send heartbeat if there are errors or notable events
  // Otherwise assume everything is fine (reduce alert fatigue)
  const hasErrors = state.stats.errors > 0;
  const hasSlots = state.stats.slots > 0;
  const tabsInQueue = Object.values(state.tabs).filter(t => t.inQueue).length;

  // Skip if nothing interesting happened
  if (!hasErrors && !hasSlots && tabsInQueue === 0) {
    log('Heartbeat skipped - nothing to report');
    return;
  }

  const uptime = Math.floor((Date.now() - state.startTime) / 60000);
  const hours = Math.floor(uptime / 60);
  const mins = uptime % 60;

  let msg = `💓 <b>HOURLY REPORT</b>\n\n`;
  msg += `⏱ Uptime: ${hours}h ${mins}m\n`;
  msg += `🔍 Checks: ${state.stats.checks}\n`;

  if (hasSlots) {
    msg += `🎯 Slots found: ${state.stats.slots}\n`;
  }

  if (hasErrors) {
    msg += `⚠️ Errors: ${state.stats.errors}\n`;
    if (state.lastError) {
      msg += `└ ${state.lastError}\n`;
    }
  }

  if (tabsInQueue > 0) {
    msg += `\n⏳ Tabs in queue: ${tabsInQueue}\n`;
  }

  await tg(msg);
}

// ============================================================================
// STARTUP
// ============================================================================

let startLock = false;

async function start() {
  // Prevent multiple start() calls
  if (startLock) {
    log('Start already in progress');
    return;
  }
  startLock = true;

  try {
    log('Service worker starting...');

    // Load state first
    await loadState();

    // Initialize if needed
    await initialize();

    // Set up alarms (clear first to avoid duplicates)
    await chrome.alarms.clearAll();
    chrome.alarms.create('heartbeat', { periodInMinutes: CONFIG.HEARTBEAT_INTERVAL });
    // First cycle alarm will be set after first run completes

    // Start Telegram polling
    pollTelegram();

    // First cycle in 10 seconds
    setTimeout(runCycle, 10000);

    log('Started');
  } finally {
    startLock = false;
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Handle all startup scenarios - only ONE will actually run due to locks
chrome.runtime.onInstalled.addListener(() => {
  log('onInstalled triggered');
  start();
});

chrome.runtime.onStartup.addListener(() => {
  log('onStartup triggered');
  start();
});

// Service worker wake-up (covers edge cases)
log('Script loaded');
start();
