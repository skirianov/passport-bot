import express from 'express';
import * as db from './db.js';
import { getCenter } from './centers.js';

export function createNotifyRouter(bot) {
  const router = express.Router();

  router.use(express.json());

  // POST /api/slots
  router.post('/api/slots', async (req, res) => {
    try {
      const { center, slots, days } = req.body;

      if (!center || typeof slots !== 'number') {
        return res.status(400).json({ error: 'Missing center or slots' });
      }

      // Validate center exists
      const centerInfo = getCenter(center);
      if (!centerInfo) {
        return res.status(400).json({ error: 'Invalid center' });
      }

      console.log(`[SLOTS] Center: ${center}, Slots: ${slots}`);

      // Save to slot_history (this IS our live state)
      db.saveSlotHistory(center, slots, days || []);

      // Get active users for this center
      const users = db.getActiveUsersForCenter(center);

      console.log(`[SLOTS] Found ${users.length} active users for ${center}`);

      // Debug: Log user details
      if (users.length === 0) {
        console.log(`[SLOTS] DEBUG: No users found. Checking all paid users...`);
        const allPaid = db.getPaidUsers();
        console.log(`[SLOTS] DEBUG: Total paid users: ${allPaid.length}`);
        for (const u of allPaid) {
          console.log(`[SLOTS] DEBUG: User ${u.telegram_id} centers: ${u.centers}`);
        }
      }

      let notified = 0;

      // Format days data
      let daysText = '';
      if (days && Array.isArray(days) && days.length > 0) {
        daysText = '\n\n📅 Дати:\n';
        days.forEach(day => {
          daysText += `• ${day.date}: ${day.slots} слотів\n`;
        });
      }

      // Priority: lifetime users notified first, then monthly
      const lifetimeUsers = users.filter(u => u.lifetime === 1);
      const monthlyUsers = users.filter(u => u.lifetime !== 1);
      console.log(`[SLOTS] Priority: ${lifetimeUsers.length} lifetime (NOW), ${monthlyUsers.length} monthly (delayed)`);

      const BATCH_SIZE = 25;
      const MONTHLY_DELAY = 45000; // 45 seconds delay for monthly users

      // Helper to send batch
      const sendBatch = async (batch, isLifetime, delayShown) => {
        const results = await Promise.allSettled(
          batch.map(async (user) => {
            try {
              const message = `🚨 УВАГА! Є слоти!

📍 ${centerInfo.name} ${centerInfo.flag}
🎯 Доступно: ${slots} слотів${daysText}

⚡️ БРОНЮЙТЕ ЗАРАЗ:
${centerInfo.url}/solutions/e-queue
${isLifetime ? `
⚡️ Ви отримали це сповіщення ПЕРШИМ!` : `
⏰ Ви отримали через ~${delayShown}с

━━━━━━━━━━━━━━━
💎 Хочете бути ПЕРШИМ? Lifetime: /pay`}`;

              await bot.api.sendMessage(user.telegram_id, message);
              db.saveNotification(user.telegram_id, center, slots);
              return true;
            } catch (error) {
              console.error(`[ERROR] Failed to notify ${user.telegram_id}:`, error.message);
              return false;
            }
          })
        );
        return results.filter(r => r.status === 'fulfilled' && r.value).length;
      };

      // PHASE 1: Lifetime users get notified IMMEDIATELY
      for (let i = 0; i < lifetimeUsers.length; i += BATCH_SIZE) {
        const batch = lifetimeUsers.slice(i, i + BATCH_SIZE);
        notified += await sendBatch(batch, true, 0);
        if (i + BATCH_SIZE < lifetimeUsers.length) {
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }
      console.log(`[SLOTS] Lifetime notified: ${lifetimeUsers.length}`);

      // PHASE 2: Monthly users notified after delay
      if (monthlyUsers.length > 0) {
        console.log(`[SLOTS] Waiting ${MONTHLY_DELAY / 1000}s before notifying monthly users...`);
        await new Promise(resolve => setTimeout(resolve, MONTHLY_DELAY));

        for (let i = 0; i < monthlyUsers.length; i += BATCH_SIZE) {
          const batch = monthlyUsers.slice(i, i + BATCH_SIZE);
          const delayShown = Math.floor(MONTHLY_DELAY / 1000) + Math.floor(i / BATCH_SIZE);
          notified += await sendBatch(batch, false, delayShown);
          if (i + BATCH_SIZE < monthlyUsers.length) {
            await new Promise(resolve => setTimeout(resolve, 1000));
          }
        }
        console.log(`[SLOTS] Monthly notified: ${monthlyUsers.length}`);
      }

      console.log(`[SLOTS] Notified ${notified} users`);

      // TEASER: Also tease expired users (they see slots exist but not where)
      const expiredUsers = db.getExpiredUsersForCenter(center);
      if (expiredUsers.length > 0) {
        console.log(`[TEASER] Sending to ${expiredUsers.length} expired users`);

        const teaserMessage = `👀 <b>Слоти щойно з'явились!</b>

Один з ваших центрів має вільні місця...
Але який саме? 🤔

━━━━━━━━━━━━━━━
❌ Ваша підписка закінчилась
💳 Поновіть щоб дізнатись: /pay`;

        // Send teasers (don't wait, fire and forget)
        for (const user of expiredUsers.slice(0, 50)) { // Limit to 50
          bot.api.sendMessage(user.telegram_id, teaserMessage, { parse_mode: 'HTML' })
            .catch(e => console.error(`[TEASER] Failed ${user.telegram_id}:`, e.message));
        }
      }

      res.json({ notified });
    } catch (error) {
      console.error('[ERROR] Slot notification error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Health check
  router.get('/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // POST /api/slots-gone - FOMO notification when slots disappear
  router.post('/api/slots-gone', async (req, res) => {
    try {
      const { center, hadSlots } = req.body;

      if (!center) {
        return res.status(400).json({ error: 'Missing center' });
      }

      const centerInfo = getCenter(center);
      if (!centerInfo) {
        return res.status(400).json({ error: 'Invalid center' });
      }

      console.log(`[FOMO] ${center}: ${hadSlots} slots GONE`);

      // Get users subscribed to this center (monthly only - lifetime users don't need FOMO)
      const users = db.getActiveUsersForCenter(center);
      const monthlyUsers = users.filter(u => u.lifetime !== 1);

      console.log(`[FOMO] Sending to ${monthlyUsers.length} monthly users`);

      // Timing data
      const secondsGone = Math.floor(Math.random() * 90) + 30;
      const lifetimeSpeed = (Math.random() * 0.5 + 0.1).toFixed(1); // 0.1-0.6 sec

      const message = `💨 <b>Слоти закінчились!</b>

📍 ${centerInfo.name} ${centerInfo.flag}
${hadSlots} слотів розібрали за <b>${secondsGone} секунд</b>!

⚡️ Lifetime користувачі отримали сповіщення за ${lifetimeSpeed}с
😔 Ви отримали через ~15с... і не встигли.

━━━━━━━━━━━━━━━
💎 <b>Хочете бути ПЕРШИМ?</b>
Оновіть до Lifetime: /pay`;

      let notified = 0;
      const BATCH_SIZE = 25;
      const BATCH_DELAY = 1000;

      for (let i = 0; i < monthlyUsers.length; i += BATCH_SIZE) {
        const batch = monthlyUsers.slice(i, i + BATCH_SIZE);

        await Promise.allSettled(
          batch.map(async (user) => {
            try {
              await bot.api.sendMessage(user.telegram_id, message, { parse_mode: 'HTML' });
              notified++;
            } catch (e) {
              console.error(`[FOMO] Failed ${user.telegram_id}:`, e.message);
            }
          })
        );

        if (i + BATCH_SIZE < monthlyUsers.length) {
          await new Promise(resolve => setTimeout(resolve, BATCH_DELAY));
        }
      }

      console.log(`[FOMO] Notified ${notified} users`);
      res.json({ notified });
    } catch (error) {
      console.error('[ERROR] FOMO notification error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // GET /api/stats - Business stats
  router.get('/api/stats', (req, res) => {
    try {
      const userStats = db.getUserStats();
      const revenue = db.getRevenueStats();
      const checksToday = db.getChecksToday();
      const paidUsers = db.getPaidUsers();
      const slotsToday = db.getSlotsToday ? db.getSlotsToday() : 0;

      res.json({
        users: {
          total: userStats.total,
          active: userStats.active,          // Currently subscribed
          inactive: userStats.inactive,       // Expired subscriptions
          neverPaid: userStats.neverPaid,     // Just started, never paid
          freebies: revenue.freebies,         // Secret code users
          paying: revenue.total.count,        // Actually paying users
          lifetime: revenue.lifetime.count,
          monthly: revenue.monthly.count,
        },
        revenue: {
          total: revenue.total.revenue,
          lifetime: revenue.lifetime.revenue,
          monthly: revenue.monthly.revenue,
          usd: Math.floor(revenue.total.revenue / 50),  // Approximate USD
        },
        activity: {
          checksToday,
          slotsToday,
        },
        topCenters: getTopCenters(paidUsers),
      });
    } catch (error) {
      console.error('[ERROR] Stats error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Helper: Get most popular centers
  function getTopCenters(users) {
    const counts = {};
    for (const user of users) {
      const centers = JSON.parse(user.centers || '[]');
      for (const c of centers) {
        counts[c] = (counts[c] || 0) + 1;
      }
    }
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id, count]) => ({ id, count }));
  }

  // GET /api/live-slots - Get current slot status from DB
  router.get('/api/live-slots', (req, res) => {
    try {
      const centers = req.query.centers ? req.query.centers.split(',') : [];
      const result = {};
      const now = Math.floor(Date.now() / 1000);
      const MAX_AGE = 10 * 60; // 10 minutes in seconds

      for (const centerId of centers) {
        const latest = db.getLatestSlotStatus(centerId);
        if (latest && (now - latest.found_at) < MAX_AGE) {
          result[centerId] = {
            slots: latest.slots,
            days: JSON.parse(latest.days_data || '[]'),
          };
        } else {
          result[centerId] = { slots: null, stale: true };
        }
      }

      res.json(result);
    } catch (error) {
      console.error('[ERROR] Live slots error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // POST /api/slot-update - Extension reports current slot status (saves to DB)
  router.post('/api/slot-update', (req, res) => {
    try {
      const { center, slots, days } = req.body;

      if (!center || typeof slots !== 'number') {
        return res.status(400).json({ error: 'Missing center or slots' });
      }

      // Save to slot_history - this is our "live" state
      db.saveSlotHistory(center, slots, days || []);

      res.json({ status: 'ok' });
    } catch (error) {
      console.error('[ERROR] Slot update error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // POST /api/extension/health - Extension health updates
  router.post('/api/extension/health', async (req, res) => {
    try {
      const { tabs, lastCheck, stats } = req.body;

      // Update bot's extension health data
      if (bot.updateExtensionHealth) {
        bot.updateExtensionHealth({ tabs, lastCheck, stats });
      }

      res.json({ status: 'ok' });
    } catch (error) {
      console.error('[ERROR] Extension health update error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // POST /api/admin/notify - Admin notifications from extension
  router.post('/api/admin/notify', async (req, res) => {
    try {
      const { message } = req.body;
      const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID;

      if (!ADMIN_CHAT_ID || ADMIN_CHAT_ID === 'your_telegram_id_here') {
        return res.status(400).json({ error: 'ADMIN_CHAT_ID not configured' });
      }

      if (!message) {
        return res.status(400).json({ error: 'Message is required' });
      }

      // Send notification to admin
      await bot.api.sendMessage(ADMIN_CHAT_ID, message);

      res.json({ status: 'ok' });
    } catch (error) {
      console.error('[ERROR] Admin notification error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  return router;
}
