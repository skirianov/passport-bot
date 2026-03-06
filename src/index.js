import 'dotenv/config';
import { createBot } from './bot.js';
import { createNotifyRouter } from './notify.js';
import * as db from './db.js';
import express from 'express';

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID;
const PORT = process.env.PORT || 3000;

if (!BOT_TOKEN) {
  console.error('❌ BOT_TOKEN is required in .env');
  process.exit(1);
}

if (BOT_TOKEN === 'your_telegram_bot_token_here' || BOT_TOKEN.length < 20) {
  console.error('❌ Invalid BOT_TOKEN in .env file');
  console.error('   Please get your bot token from @BotFather on Telegram');
  console.error('   and update the .env file with: BOT_TOKEN=your_actual_token');
  process.exit(1);
}

console.log('🚀 Starting passport bot...');

// Create bot
const bot = createBot(BOT_TOKEN, ADMIN_CHAT_ID);

// Create Express app for HTTP endpoints
const app = express();
app.use(createNotifyRouter(bot));

// Start Express server
app.listen(PORT, () => {
  console.log(`✅ HTTP server listening on port ${PORT}`);
});

// Start bot - handle webhook deletion gracefully
async function startBot() {
  try {
    // Validate token first
    const me = await bot.api.getMe();
    console.log(`✅ Bot authenticated: @${me.username}`);

    // Delete webhook if exists (ignore 404)
    try {
      await bot.api.deleteWebhook({ drop_pending_updates: false });
    } catch (webhookError) {
      // 404 is fine - means no webhook was set
      if (webhookError.error_code !== 404) {
        throw webhookError;
      }
    }

    // Start polling
    await bot.start();
    console.log('✅ Bot started successfully and polling for updates');

    // Notify admin
    if (ADMIN_CHAT_ID && ADMIN_CHAT_ID !== 'your_telegram_id_here') {
      bot.api.sendMessage(ADMIN_CHAT_ID, '🤖 Бот запущено!')
        .catch(err => console.error('Failed to notify admin:', err));
    }

    // Start subscription reminder system (runs every 6 hours)
    startSubscriptionReminders(bot);

  } catch (error) {
    console.error('❌ Failed to start bot:', error.message || error);

    if (error.error_code === 401) {
      console.error('\n💡 Unauthorized - The BOT_TOKEN is invalid');
      console.error('   Please check your token from @BotFather');
    } else {
      console.error('\n💡 Error details:', {
        method: error.method,
        error_code: error.error_code,
        description: error.description
      });
    }

    process.exit(1);
  }
}

startBot();

// ============================================================================
// SUBSCRIPTION REMINDER SYSTEM
// ============================================================================

async function startSubscriptionReminders(bot) {
  console.log('📢 Starting subscription reminder system...');

  // Run immediately on start, then every 6 hours
  await runReminderCheck(bot);
  setInterval(() => runReminderCheck(bot), 6 * 60 * 60 * 1000);
}

// Track last heartbeat date to send only once per day
let lastHeartbeatDate = null;

async function runReminderCheck(bot) {
  console.log('[REMINDER] Running subscription check...');

  try {
    // HEARTBEAT: Once per day, reassure active users the system is alive
    const today = new Date().toISOString().split('T')[0];
    if (lastHeartbeatDate !== today) {
      lastHeartbeatDate = today;
      await sendDailyHeartbeat(bot);
    }
    // 1. Users expiring in 3 days - WARNING
    const expiringIn3Days = db.getUsersExpiringIn(3);
    for (const user of expiringIn3Days) {
      const msg = `⚠️ <b>Підписка закінчується через 3 дні!</b>

Не пропустіть слоти — поновіть зараз!

🔥 <b>Акція:</b> Lifetime <s>7000⭐</s> → 5000⭐
💎 Більше ніколи не платити + сповіщення ПЕРШИМ!

/pay`;

      await bot.api.sendMessage(user.telegram_id, msg, { parse_mode: 'HTML' })
        .catch(e => console.error(`[REMINDER] Failed 3-day warning ${user.telegram_id}:`, e.message));

      await sleep(100); // Rate limit protection
    }
    console.log(`[REMINDER] Sent ${expiringIn3Days.length} 3-day warnings`);

    // 2. Users expiring in 1 day - URGENT
    const expiringIn1Day = db.getUsersExpiringIn(1);
    for (const user of expiringIn1Day) {
      const msg = `🚨 <b>УВАГА! Підписка закінчується ЗАВТРА!</b>

Після завтра ви не отримуватимете сповіщення про слоти.
Хтось інший забере ваше місце.

💳 Поновіть зараз: /pay

💎 Або оновіть до Lifetime — назавжди!`;

      await bot.api.sendMessage(user.telegram_id, msg, { parse_mode: 'HTML' })
        .catch(e => console.error(`[REMINDER] Failed 1-day warning ${user.telegram_id}:`, e.message));

      await sleep(100);
    }
    console.log(`[REMINDER] Sent ${expiringIn1Day.length} 1-day warnings`);

    // 3. Users just expired - RIP
    const justExpired = db.getUsersJustExpired();
    for (const user of justExpired) {
      const msg = `❌ <b>Ваша підписка закінчилась</b>

Ви більше не отримуєте сповіщення про слоти.
Поки ви читаєте це, хтось вже бронює місце...

━━━━━━━━━━━━━━━
💳 Поновити: /pay
💎 Lifetime (назавжди): <s>7000⭐</s> → 5000⭐`;

      await bot.api.sendMessage(user.telegram_id, msg, { parse_mode: 'HTML' })
        .catch(e => console.error(`[REMINDER] Failed expired notice ${user.telegram_id}:`, e.message));

      await sleep(100);
    }
    console.log(`[REMINDER] Sent ${justExpired.length} expiry notices`);

  } catch (error) {
    console.error('[REMINDER] Error:', error);
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Daily heartbeat - reassure users the system is alive
async function sendDailyHeartbeat(bot) {
  console.log('[HEARTBEAT] Sending daily status to active users...');

  try {
    const activeUsers = db.getAllUsersForBroadcast();
    console.log(`[HEARTBEAT] ${activeUsers.length} active users to notify`);

    // Only send if it's a reasonable hour (9 AM - 10 PM Kyiv time)
    const kyivHour = new Date().toLocaleString('en-US', {
      timeZone: 'Europe/Kyiv',
      hour: 'numeric',
      hour12: false
    });
    const hour = parseInt(kyivHour);

    if (hour < 9 || hour > 22) {
      console.log(`[HEARTBEAT] Skipping - not a good hour (${hour}:00 Kyiv)`);
      return;
    }

    const message = `✅ <b>Система працює</b>

🤖 Моніторинг активний 24/7
📡 16 центрів перевіряються щохвилини
🔔 Ви отримаєте сповіщення одразу як з'являться слоти

<i>Це щоденне повідомлення — бот живий!</i>`;

    let sent = 0;
    for (const user of activeUsers) {
      try {
        await bot.api.sendMessage(user.telegram_id, message, { parse_mode: 'HTML' });
        sent++;
        await sleep(50); // Small delay to avoid rate limits
      } catch (e) {
        // User might have blocked the bot
      }
    }

    console.log(`[HEARTBEAT] Sent to ${sent}/${activeUsers.length} users`);
  } catch (error) {
    console.error('[HEARTBEAT] Error:', error);
  }
}

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n🛑 Shutting down...');
  bot.stop();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n🛑 Shutting down...');
  bot.stop();
  process.exit(0);
});
