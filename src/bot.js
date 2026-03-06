import { Bot, InlineKeyboard } from 'grammy';
import * as db from './db.js';
import { CENTERS, getCenter, getCenterIds, getCentersGroupedByCountry } from './centers.js';

export function createBot(token, adminChatId) {
  const bot = new Bot(token);

  // ============================================================================
  // HELPERS
  // ============================================================================

  // Helper: Check if user is paid
  const isUserPaid = (user) => {
    if (!user) return false;
    if (user.lifetime === 1) return true;
    if (user.paid_until) {
      const now = Math.floor(Date.now() / 1000);
      return user.paid_until > now;
    }
    return false;
  };

  // Helper: Format date
  const formatDate = (timestamp) => {
    if (!timestamp) return 'Не визначено';
    const date = new Date(timestamp * 1000);
    return date.toLocaleDateString('uk-UA', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  };

  // Helper: Get centers grouped by country (for display)
  const getCentersByCountryForDisplay = () => {
    return getCentersGroupedByCountry();
  };

  // /start command
  bot.command('start', async (ctx) => {
    const userId = ctx.from.id;
    const username = ctx.from.username;
    const firstName = ctx.from.first_name;

    // Create user if doesn't exist
    let user = db.getUser(userId);
    if (!user) {
      db.createUser(userId, username, firstName);
      user = db.getUser(userId);
    }

    const keyboard = new InlineKeyboard()
      .text('🎯 Вибрати центри', 'select_centers')
      .row()
      .text('💳 Оплатити', 'pay');

    await ctx.reply(
      `🛂 <b>Моніторинг черги на паспорт</b>

Слідкую за центрами ДП "Документ" 24/7.
Миттєво повідомлю, коли з'являться слоти.

💰 <b>Вартість:</b>
• 🧪 0⭐ — 3 дні БЕЗКОШТОВНО (спробувати)
• ⭐ 299 — 1 місяць
• 💎 2999⭐ — Назавжди (сповіщення першим!)

👇 Оберіть центри та оплатіть:`,
      { reply_markup: keyboard, parse_mode: 'HTML' }
    );
  });

  // /centers command
  bot.command('centers', async (ctx) => {
    await showCentersSelection(ctx);
  });

  // /pay command
  bot.command('pay', async (ctx) => {
    await showPaymentOptions(ctx);
  });

  // /status command
  bot.command('status', async (ctx) => {
    const userId = ctx.from.id;
    const user = db.getUser(userId);

    if (!user) {
      await ctx.reply('Спочатку виконайте /start');
      return;
    }

    const centers = JSON.parse(user.centers || '[]');
    const centerNames = centers
      .map(id => {
        const info = getCenter(id);
        return info ? `${info.name} ${info.flag}` : id;
      })
      .join(', ') || 'Не обрано';

    const isPaid = isUserPaid(user);
    let statusText = '';
    let extras = '';

    if (user.lifetime === 1) {
      statusText = '💎 Підписка: Назавжди\n⚡️ Ви отримуєте сповіщення ПЕРШИМ!';
    } else if (isPaid) {
      statusText = `✅ Підписка активна до: ${formatDate(user.paid_until)}`;
    } else {
      statusText = '❌ Підписка неактивна';
      extras = `\n\n💳 Підпишіться: /pay`;
    }

    await ctx.reply(
      `📊 <b>Статус підписки</b>

${statusText}

📍 <b>Обрані центри:</b>
${centerNames}
${extras}`,
      { parse_mode: 'HTML' }
    );
  });

  // Forward unhandled text messages
  bot.on('message:text', async (ctx, next) => {
    await next();
  });

  // /help command
  bot.command('help', async (ctx) => {
    await ctx.reply(
      `🛂 <b>Моніторинг черги на паспорт</b>

Бот слідкує за центрами ДП "Документ" 24/7 і миттєво сповіщає про вільні слоти.

<b>Як користуватися:</b>
1. /centers — обрати центри
2. /pay — оплатити підписку
3. Отримувати сповіщення ⚡️

<b>Тарифи:</b>
• 🧪 0⭐ — 3 дні БЕЗКОШТОВНО (тест)
• ⭐ 299 — 1 місяць
• 💎 2999⭐ — Назавжди + сповіщення ПЕРШИМ

/status — перевірити підписку
/start — головне меню`,
      { parse_mode: 'HTML' }
    );
  });

  // Callback: select_centers
  bot.callbackQuery('select_centers', async (ctx) => {
    await ctx.answerCallbackQuery();
    await showCentersSelection(ctx);
  });

  // Callback: pay
  bot.callbackQuery('pay', async (ctx) => {
    await ctx.answerCallbackQuery();
    await showPaymentOptions(ctx);
  });

  // Callback: noop (for country headers)
  bot.callbackQuery('noop', async (ctx) => {
    await ctx.answerCallbackQuery();
  });

  // Callback: select all centers
  bot.callbackQuery('select_all', async (ctx) => {
    const userId = ctx.from.id;
    const allCenterIds = getCenterIds();
    db.updateUserCenters(userId, allCenterIds);
    await ctx.answerCallbackQuery(`✅ Обрано всі ${allCenterIds.length} центрів`);
    await showCentersSelection(ctx);
  });

  // Callback: deselect all centers
  bot.callbackQuery('select_none', async (ctx) => {
    const userId = ctx.from.id;
    db.updateUserCenters(userId, []);
    await ctx.answerCallbackQuery('❌ Всі центри скинуто');
    await showCentersSelection(ctx);
  });

  // Callback: toggle_center
  bot.callbackQuery(/^toggle_center:(.+)$/, async (ctx) => {
    const centerId = ctx.match[1];
    const userId = ctx.from.id;

    let user = db.getUser(userId);
    if (!user) {
      await ctx.answerCallbackQuery('Спочатку виконайте /start');
      return;
    }

    const centers = JSON.parse(user.centers || '[]');
    const index = centers.indexOf(centerId);

    if (index > -1) {
      centers.splice(index, 1);
      await ctx.answerCallbackQuery(`❌ Видалено`);
    } else {
      centers.push(centerId);
      await ctx.answerCallbackQuery(`✅ Додано`);
    }

    db.updateUserCenters(userId, centers);
    await showCentersSelection(ctx);
  });

  // Callback: save_centers
  bot.callbackQuery('save_centers', async (ctx) => {
    const userId = ctx.from.id;
    const user = db.getUser(userId);

    if (!user) {
      await ctx.answerCallbackQuery('Помилка');
      return;
    }

    const centers = JSON.parse(user.centers || '[]');

    if (centers.length === 0) {
      await ctx.answerCallbackQuery('Оберіть хоча б один центр');
      return;
    }

    await ctx.answerCallbackQuery('✅ Центри збережено!');
    await ctx.editMessageText(
      `✅ Обрані центри збережено!\n\n` +
      `Обрано центрів: ${centers.length}\n\n` +
      `${!isUserPaid(user) ? '💳 Тепер оплатіть підписку: /pay' : '✅ Ви отримуватимете сповіщення!'}`,
      {
        reply_markup: new InlineKeyboard()
          .text('Оплатити', 'pay')
          .row()
          .text('Повернутися до вибору', 'select_centers')
      }
    );
  });

  // Callback: status
  bot.callbackQuery('status', async (ctx) => {
    await ctx.answerCallbackQuery();
    const userId = ctx.from.id;
    const user = db.getUser(userId);

    if (!user) {
      await ctx.reply('Спочатку виконайте /start');
      return;
    }

    const centers = JSON.parse(user.centers || '[]');
    const centerNames = centers
      .map(id => {
        const info = getCenter(id);
        return info ? `${info.name} ${info.flag}` : id;
      })
      .join(', ') || 'Не обрано';

    const isPaid = isUserPaid(user);
    let statusText = '';

    if (user.lifetime === 1) {
      statusText = '✅ Підписка: Назавжди';
    } else if (isPaid) {
      statusText = `✅ Підписка активна до: ${formatDate(user.paid_until)}`;
    } else {
      statusText = '❌ Підписка неактивна';
    }

    const keyboard = new InlineKeyboard()
      .text('💳 Оплатити', 'pay')
      .text('📍 Центри', 'select_centers');

    try {
      await ctx.editMessageText(
        `📊 Статус підписки\n\n${statusText}\n\n📍 Обрані центри:\n${centerNames}\n\n${!isPaid ? '💳 Для отримання сповіщень необхідно оплатити підписку' : ''}`,
        { reply_markup: keyboard }
      );
    } catch (error) {
      await ctx.reply(
        `📊 Статус підписки\n\n${statusText}\n\n📍 Обрані центри:\n${centerNames}\n\n${!isPaid ? '💳 Для отримання сповіщень необхідно оплатити підписку' : ''}`,
        { reply_markup: keyboard }
      );
    }
  });

  // Callback: payment options
  bot.callbackQuery(/^pay_(day|month|lifetime)$/, async (ctx) => {
    const type = ctx.match[1];
    const userId = ctx.from.id;

    let amount, title, description;

    if (type === 'lifetime') {
      amount = 2999;
      title = 'Підписка назавжди';
      description = 'Необмежена підписка + сповіщення ПЕРШИМ';
    } else if (type === 'month') {
      amount = 299;
      title = 'Підписка на 1 місяць';
      description = 'Підписка на 30 днів зі сповіщеннями про слоти';
    } else {
      // day - FREE trial
      amount = 0;
      title = 'Безкоштовний тест на 3 дні';
      description = 'Пробна підписка на 72 години БЕЗКОШТОВНО';
    }

    // Handle free trial differently - activate immediately
    if (amount === 0) {
      await ctx.answerCallbackQuery();

      let paidUntil = null;
      let lifetime = 0;

      // 3 days free trial
      paidUntil = Math.floor(Date.now() / 1000) + (3 * 24 * 60 * 60);

      db.updateUserPayment(userId, paidUntil, lifetime);

      const user = db.getUser(userId);
      const centers = JSON.parse(user.centers || '[]');

      await ctx.reply(
        `✅ <b>Безкоштовний тест активовано!</b>\n\n` +
        `🧪 Пробна підписка на 3 дні\n` +
        `⏰ До: ${formatDate(paidUntil)}\n\n` +
        `Зачекайте, перевіряю ваші центри...`,
        { parse_mode: 'HTML' }
      );

      // Send immediate status of selected centers
      await sendImmediateStatus(ctx, centers);
      return;
    }

    // Store payment type in payload
    const payload = JSON.stringify({ type, userId, timestamp: Date.now() });

    try {
      await ctx.answerCallbackQuery();
      await ctx.api.sendInvoice(
        ctx.chat.id,
        title,
        description,
        payload,
        'XTR', // Telegram Stars
        [{ label: title, amount }]
      );
    } catch (error) {
      console.error('Error sending invoice:', error);
      await ctx.reply('❌ Помилка при створенні рахунку. Спробуйте пізніше.');
    }
  });

  // Handle successful payment
  bot.on('pre_checkout_query', async (ctx) => {
    await ctx.answerPreCheckoutQuery(true);
  });

  bot.on(':successful_payment', async (ctx) => {
    const userId = ctx.from.id;
    const payment = ctx.message.successful_payment;

    // Parse payment type from payload
    let paymentData = {};
    try {
      paymentData = JSON.parse(payment.invoice_payload || '{}');
    } catch (e) {
      console.error('Failed to parse payment payload:', e);
      // Fallback: determine by amount
      if (payment.total_amount === 2999) {
        paymentData.type = 'lifetime';
      } else if (payment.total_amount === 299) {
        paymentData.type = 'month';
      } else {
        paymentData.type = 'unknown';
      }
    }

    const { type } = paymentData;

    let paidUntil = null;
    let lifetime = 0;

    if (type === 'lifetime' || payment.total_amount === 2999) {
      lifetime = 1;
    } else if (type === 'month' || payment.total_amount === 299) {
      // 1 month from now
      paidUntil = Math.floor(Date.now() / 1000) + (30 * 24 * 60 * 60);
    } else {
      // Fallback
      paidUntil = Math.floor(Date.now() / 1000) + (30 * 24 * 60 * 60);
    }

    db.updateUserPayment(userId, paidUntil, lifetime);

    const user = db.getUser(userId);
    const centers = JSON.parse(user.centers || '[]');

    const isMonth = type === 'month' || payment.total_amount === 299;
    let subText;
    if (lifetime) {
      subText = '💎 Підписка: Назавжди';
    } else if (isMonth) {
      subText = `⭐ Підписка до: ${formatDate(paidUntil)}`;
    } else {
      subText = `⭐ Підписка до: ${formatDate(paidUntil)}`;
    }

    await ctx.reply(
      `✅ <b>Дякую за оплату!</b>\n\n` +
      `${subText}\n\n` +
      `Зачекайте, перевіряю статус ваших центрів...`,
      { parse_mode: 'HTML' }
    );

    // Notify admin about payment
    if (adminChatId) {
      const emoji = lifetime ? '💎' : '⭐';
      const amount = payment.total_amount;
      const typeText = lifetime ? 'НАЗАВЖДИ' : 'ПІДПИСКА';
      const username = ctx.from.username ? `@${ctx.from.username}` : ctx.from.first_name || 'Невідомо';

      bot.api.sendMessage(
        adminChatId,
        `💰 <b>Оплата!</b> ${emoji}\n\n` +
        `👤 ${username}\n` +
        `📦 ${typeText}\n` +
        `⭐ ${amount} Зірок\n` +
        `📍 Центрів: ${centers.length}`,
        { parse_mode: 'HTML' }
      ).catch(e => console.error('Failed to notify admin:', e.message));
    }

    // Send immediate status of selected centers
    await sendImmediateStatus(ctx, centers);
  });

  // Send immediate status to user after subscription
  async function sendImmediateStatus(ctx, centerIds) {
    if (!centerIds || centerIds.length === 0) {
      await ctx.reply(
        `⚠️ Ви не обрали жодного центру!\n\n` +
        `Оберіть центри: /centers`
      );
      return;
    }

    // Fetch LIVE slot status from API
    let liveData = {};
    try {
      const res = await fetch(`http://localhost:3000/api/live-slots?centers=${centerIds.join(',')}`);
      if (res.ok) {
        liveData = await res.json();
      }
    } catch (e) {
      console.log('[STATUS] Could not fetch live slots:', e.message);
    }

    let msg = `📊 <b>Статус ваших центрів:</b>\n\n`;
    let hasSlots = false;

    for (const centerId of centerIds) {
      const center = getCenter(centerId);
      if (!center) continue;

      const live = liveData[centerId];
      let status;

      if (!live || live.stale) {
        status = '⏳ перевіряється...';
      } else if (live.slots > 0) {
        status = `🟢 <b>${live.slots} слотів!</b>`;
        hasSlots = true;
      } else {
        status = '🔴 немає слотів';
      }

      msg += `${center.flag} ${center.name}: ${status}\n`;
    }

    msg += `\n━━━━━━━━━━━━━━━━━━━━━\n`;

    if (hasSlots) {
      msg += `🚨 <b>СЛОТИ Є ЗАРАЗ!</b>\n`;
      msg += `⚡️ Бронюйте негайно!\n\n`;
    } else {
      msg += `🔔 Ви отримаєте сповіщення\nодразу як з'являться слоти!\n\n`;
    }

    msg += `💡 Слоти зазвичай з'являються о :00 та :30`;

    await ctx.reply(msg, { parse_mode: 'HTML' });
  }

  // Helper: Show centers selection - BETTER UI
  async function showCentersSelection(ctx) {
    const userId = ctx.from.id;
    let user = db.getUser(userId);

    if (!user) {
      user = { centers: '[]' };
    }

    const selectedCenters = JSON.parse(user.centers || '[]');
    const grouped = getCentersByCountryForDisplay();

    // Total centers for display
    const totalCenters = getCenterIds().length;

    let text = `🌍 <b>Оберіть центри для моніторингу</b>\n\n`;
    text += `Обрано: ${selectedCenters.length} / ${totalCenters} центрів\n`;
    text += `━━━━━━━━━━━━━━━━━━━━━\n\n`;

    const keyboard = new InlineKeyboard();

    for (const [countryName, centers] of Object.entries(grouped)) {
      const flag = centers[0]?.flag || '';

      // Country header as non-clickable row
      keyboard.text(`${flag} ${countryName}`, 'noop').row();

      // Centers in this country - 2 per row for compact view
      for (let i = 0; i < centers.length; i += 2) {
        const c1 = centers[i];
        const c2 = centers[i + 1];

        const isSelected1 = selectedCenters.includes(c1.id);
        keyboard.text(
          `${isSelected1 ? '✅' : '⬜'} ${c1.name}`,
          `toggle_center:${c1.id}`
        );

        if (c2) {
          const isSelected2 = selectedCenters.includes(c2.id);
          keyboard.text(
            `${isSelected2 ? '✅' : '⬜'} ${c2.name}`,
            `toggle_center:${c2.id}`
          );
        }
        keyboard.row();
      }
    }

    keyboard.row();
    keyboard.text('✅ ВСІ ЦЕНТРИ', 'select_all').text('❌ СКИНУТИ', 'select_none').row();
    keyboard.text('💾 ЗБЕРЕГТИ', 'save_centers').row();
    keyboard.text('💳 Оплатити', 'pay').text('📊 Статус', 'status');

    try {
      if (ctx.callbackQuery) {
        await ctx.editMessageText(text, { reply_markup: keyboard, parse_mode: 'HTML' });
      } else {
        await ctx.reply(text, { reply_markup: keyboard, parse_mode: 'HTML' });
      }
    } catch (error) {
      // Ignore "message is not modified" error - happens when content is identical
      if (error.description?.includes('message is not modified')) {
        return; // Silent ignore
      }
      console.error('Error showing centers:', error);
      await ctx.reply(text, { reply_markup: keyboard, parse_mode: 'HTML' });
    }
  }

  // Helper: Show payment options
  async function showPaymentOptions(ctx) {
    const keyboard = new InlineKeyboard()
      .text('🧪 0⭐ — 3 дні БЕЗКОШТОВНО', 'pay_day')
      .text('⭐ 299 — місяць', 'pay_month')
      .row()
      .text('💎 2999⭐ — назавжди', 'pay_lifetime')
      .row()
      .text('📊 Статус', 'status')
      .text('📍 Центри', 'select_centers');

    const text = `💳 <b>Оберіть варіант оплати:</b>\n\n` +
      `• 🧪 0⭐ — 3 дні БЕЗКОШТОВНО (спробувати)\n` +
      `• ⭐ 299 — 1 місяць\n` +
      `• 💎 2999⭐ — Назавжди + сповіщення ПЕРШИМ\n\n` +
      `Оплата через Telegram Зірки.`;

    try {
      if (ctx.callbackQuery) {
        await ctx.editMessageText(text, { reply_markup: keyboard, parse_mode: 'HTML' });
      } else {
        await ctx.reply(text, { reply_markup: keyboard, parse_mode: 'HTML' });
      }
    } catch (error) {
      // Ignore "message is not modified" error
      if (error.description?.includes('message is not modified')) {
        return;
      }
      console.error('Error showing payment:', error);
      await ctx.reply(text, { reply_markup: keyboard, parse_mode: 'HTML' });
    }
  }

  // ============================================================================
  // ADMIN COMMANDS (only for ADMIN_CHAT_ID)
  // ============================================================================

  const isAdmin = (userId) => {
    if (!adminChatId || adminChatId === 'your_telegram_id_here') return false;
    return String(userId) === String(adminChatId);
  };

  // /admin stats
  bot.command('admin', async (ctx) => {
    const userId = ctx.from.id;

    if (!isAdmin(userId)) {
      await ctx.reply('❌ Доступ заборонено');
      return;
    }

    const args = ctx.message.text.split(' ').slice(1);
    const subcommand = args[0] || 'help';

    switch (subcommand) {
      case 'stats':
        await handleAdminStats(ctx);
        break;
      case 'users':
        await handleAdminUsers(ctx);
        break;
      case 'broadcast':
        if (args.length < 2) {
          await ctx.reply('Використання: /admin broadcast <повідомлення>');
          return;
        }
        const message = args.slice(1).join(' ');
        await handleAdminBroadcast(ctx, message);
        break;
      case 'health':
        await handleAdminHealth(ctx);
        break;
      default:
        await ctx.reply(
          `📊 Адмін команди:\n\n` +
          `/admin stats - Статистика (користувачі, дохід, перевірки)\n` +
          `/admin users - Список платних користувачів\n` +
          `/admin broadcast <текст> - Розсилка всім платним\n` +
          `/admin health - Статус розширення`
        );
    }
  });

  async function handleAdminStats(ctx) {
    const totalUsers = db.getTotalUsers();
    const revenue = db.getRevenueStats();
    const checksToday = db.getChecksToday();

    const message = `📊 Статистика бота\n\n` +
      `👥 Користувачів всього: ${totalUsers}\n` +
      `💰 Платних користувачів: ${revenue.total.count}\n` +
      `  • Назавжди: ${revenue.lifetime.count} (${revenue.lifetime.revenue} ⭐)\n` +
      `  • Місячних: ${revenue.monthly.count} (${revenue.monthly.revenue} ⭐)\n` +
      `💵 Загальний дохід: ${revenue.total.revenue} ⭐\n` +
      `🔍 Перевірок сьогодні: ${checksToday}`;

    await ctx.reply(message);
  }

  async function handleAdminUsers(ctx) {
    const paidUsers = db.getPaidUsers();

    if (paidUsers.length === 0) {
      await ctx.reply('Немає платних користувачів');
      return;
    }

    let message = `👥 Платні користувачі (${paidUsers.length}):\n\n`;

    for (const user of paidUsers.slice(0, 50)) { // Limit to 50 for readability
      const centers = JSON.parse(user.centers || '[]');
      const status = user.lifetime === 1
        ? 'Назавжди'
        : `До ${new Date(user.paid_until * 1000).toLocaleDateString('uk-UA')}`;

      message += `• @${user.username || 'Н/Д'} (${user.telegram_id})\n`;
      message += `  ${status}, центри: ${centers.length}\n\n`;
    }

    if (paidUsers.length > 50) {
      message += `\n... та ще ${paidUsers.length - 50} користувачів`;
    }

    await ctx.reply(message);
  }

  async function handleAdminBroadcast(ctx, message) {
    const users = db.getAllUsersForBroadcast();

    if (users.length === 0) {
      await ctx.reply('Немає платних користувачів для розсилки');
      return;
    }

    await ctx.reply(`Розсилаю повідомлення ${users.length} користувачам...`);

    let success = 0;
    let failed = 0;

    for (const user of users) {
      try {
        await bot.api.sendMessage(user.telegram_id, message);
        success++;
        // Small delay to avoid rate limits
        await new Promise(resolve => setTimeout(resolve, 50));
      } catch (error) {
        failed++;
        console.error(`Failed to send to ${user.telegram_id}:`, error.message);
      }
    }

    await ctx.reply(
      `✅ Розсилка завершена\n\n` +
      `Успішно: ${success}\n` +
      `Помилок: ${failed}`
    );
  }

  async function handleAdminHealth(ctx) {
    const now = Date.now();
    let message = `🏥 Статус системи\n\n` +
      `✅ Бот працює\n` +
      `✅ HTTP сервер працює\n\n`;

    if (bot.extensionHealth && bot.extensionHealth.tabs > 0) {
      const health = bot.extensionHealth;
      const uptime = Math.floor((now - (health.stats?.startedAt || now)) / (1000 * 60));

      message += `📊 Статистика розширення:\n` +
        `• Вкладок: ${health.tabs}\n` +
        `• Перевірок сьогодні: ${health.stats?.checksToday || 0}\n` +
        `• Слотів знайдено: ${health.stats?.slotsFound || 0}\n` +
        `• Помилок: ${health.stats?.errors || 0}\n` +
        `• Працює: ${uptime} хв\n\n`;

      if (health.lastCheck && Object.keys(health.lastCheck).length > 0) {
        message += `Останні перевірки:\n`;
        for (const [center, secondsAgo] of Object.entries(health.lastCheck)) {
          if (secondsAgo !== null) {
            const minutesAgo = Math.floor(secondsAgo / 60);
            message += `• ${center}: ${minutesAgo} хв тому\n`;
          } else {
            message += `• ${center}: ще не перевірялось\n`;
          }
        }
      }
    } else {
      message += `📊 Статистика розширення:\n` +
        `(Очікуємо повідомлень від розширення)`;
    }

    await ctx.reply(message);
  }

  // Store extension health data (updated via API)
  bot.extensionHealth = {
    tabs: 0,
    lastCheck: {},
    stats: {}
  };

  // Expose function to update extension health
  bot.updateExtensionHealth = (data) => {
    bot.extensionHealth = { ...bot.extensionHealth, ...data };
  };

  // Error handling
  bot.catch((err) => {
    console.error('Bot error:', err);
  });

  return bot;
}
