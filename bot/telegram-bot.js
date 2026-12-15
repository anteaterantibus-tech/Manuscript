/*
 * Telegram-бот для выдачи личных кодов синхронизации «Манускрипта».
 *
 * Обычно запускается автоматически внутри server.js, если заданы:
 *   TELEGRAM_BOT_TOKEN   — токен бота от @BotFather (секрет, не коммитить)
 *   MASHINKA_ADMIN_TOKEN — тот же админ-ключ, что у server.js
 *   MASHINKA_SYNC_URL    — публичный адрес сервера, который бот покажет пользователю
 *   TELEGRAM_ALLOWED_IDS — необязательно: список Telegram ID через запятую (пусто — всем)
 *
 * Можно запустить и отдельно:
 *   TELEGRAM_BOT_TOKEN=... MASHINKA_SERVER_URL=http://127.0.0.1:4123 MASHINKA_ADMIN_TOKEN=... \
 *   MASHINKA_SYNC_URL=https://sync.example.com node bot/telegram-bot.js
 *
 * Команды: /start, /new (или /code) — получить личный адрес и код, /id — показать свой Telegram ID.
 * Один Telegram-аккаунт получает один постоянный код; у каждого пользователя свои проекты.
 */
'use strict';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseAllowedIds(value) {
  const set = new Set();
  String(value || '').split(/[,\s]+/).forEach((s) => {
    const t = s.trim();
    if (t) set.add(t);
  });
  return set;
}

function startTelegramBot(options) {
  const opts = options || {};
  const token = String(opts.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is required');

  const adminUrl = String(
    opts.adminUrl || process.env.MASHINKA_SERVER_URL ||
    ('http://127.0.0.1:' + (Number(process.env.PORT || process.env.MASHINKA_PORT) || 4123))
  ).replace(/\/+$/, '');
  const adminToken = String(opts.adminToken || process.env.MASHINKA_ADMIN_TOKEN || '').trim();
  const syncUrl = String(opts.syncUrl || process.env.MASHINKA_SYNC_URL || '').trim().replace(/\/+$/, '');
  const allowed = parseAllowedIds(opts.allowedIds != null ? opts.allowedIds : process.env.TELEGRAM_ALLOWED_IDS);

  const apiBase = String(opts.apiBase || ('https://api.telegram.org/bot' + token)).replace(/\/+$/, '');
  let offset = 0;
  let stopped = false;
  const lastRequestAt = new Map();

  async function tg(method, body, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs || 35000);
    try {
      const res = await fetch(apiBase + '/' + method, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
        signal: ctrl.signal,
      });
      const json = await res.json();
      if (!json || !json.ok) {
        console.warn('Telegram API ' + method + ': ' + ((json && (json.description || json.error_code)) || 'error'));
      }
      return json || { ok: false };
    } catch (e) {
      if (!e || e.name !== 'AbortError') console.warn('Telegram network error: ' + ((e && e.message) || e));
      return { ok: false };
    } finally {
      clearTimeout(timer);
    }
  }

  async function createUserFor(msg) {
    const from = msg.from || {};
    const name = [from.first_name, from.last_name].filter(Boolean).join(' ') ||
      (from.username ? '@' + from.username : '');
    try {
      const res = await fetch(adminUrl + '/api/admin/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Mashinka-Admin': adminToken,
        },
        body: JSON.stringify({ telegramId: String(from.id || ''), name }),
      });
      const json = await res.json();
      if (!res.ok || !json || !json.ok || !json.user) {
        throw new Error((json && json.error) || ('HTTP ' + res.status));
      }
      return json.user;
    } catch (e) {
      console.warn('Admin API error: ' + ((e && e.message) || e));
      return null;
    }
  }

  async function sendText(chatId, text) {
    await tg('sendMessage', { chat_id: chatId, text: text, disable_web_page_preview: true });
  }

  async function handleMessage(msg) {
    const chatId = msg.chat && msg.chat.id;
    const from = msg.from || {};
    if (!chatId) return;
    const text = String(msg.text || '').trim();
    if (!text) return;
    const cmd = text.split(/\s+/)[0].replace(/@.*$/, '').toLowerCase();

    if (cmd === '/id') {
      await sendText(chatId, 'Ваш Telegram ID: ' + from.id);
      return;
    }

    if (cmd === '/start' || cmd === '/help') {
      await sendText(chatId,
        'Манускрипт — синхронизация проектов.\n\n' +
        '/new — получить личный адрес и код доступа.\n' +
        '/id — показать ваш Telegram ID.\n\n' +
        'Один код = только ваши проекты.'
      );
      return;
    }

    if (cmd === '/new' || cmd === '/code') {
      if (allowed.size && !allowed.has(String(from.id))) {
        await sendText(chatId, 'Доступ ограничен. Ваш ID: ' + from.id + '. Передайте его администратору.');
        return;
      }
      const now = Date.now();
      const last = lastRequestAt.get(String(from.id)) || 0;
      if (now - last < 3000) {
        await sendText(chatId, 'Подождите пару секунд и повторите команду.');
        return;
      }
      lastRequestAt.set(String(from.id), now);

      const user = await createUserFor(msg);
      if (!user) {
        await sendText(chatId, 'Не удалось выдать код. Попробуйте позже или обратитесь к администратору.');
        return;
      }
      let out = 'Ваш личный код доступа: ' + user.token + '\n';
      out += syncUrl
        ? ('Адрес сервера: ' + syncUrl + '\n')
        : 'Адрес сервера: уточните у администратора.\n';
      out += '\nВ приложении откройте «Проекты» → «Синхронизация», введите адрес и код и нажмите «Сохранить и синхронизировать».\nКод личный — не передавайте его другим.';
      await sendText(chatId, out);
      return;
    }

    await sendText(chatId, 'Команды: /new — получить код доступа, /id — ваш Telegram ID.');
  }

  async function pollLoop() {
    while (!stopped) {
      const json = await tg('getUpdates', { offset: offset, timeout: 25, allowed_updates: ['message'] }, 35000);
      if (json && json.ok && Array.isArray(json.result)) {
        for (const upd of json.result) {
          if (!upd || typeof upd.update_id !== 'number') continue;
          offset = Math.max(offset, upd.update_id + 1);
          if (upd.message) {
            try { await handleMessage(upd.message); }
            catch (e) { console.warn('Bot message error: ' + ((e && e.message) || e)); }
          }
        }
      } else {
        await sleep(3000);
      }
    }
  }

  pollLoop();

  return {
    stop() { stopped = true; },
  };
}

if (require.main === module) {
  startTelegramBot();
}

module.exports = { startTelegramBot };
