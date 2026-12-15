/*
 * Telegram-бот для выдачи личных кодов синхронизации «Манускрипта».
 *
 * Обычно запускается автоматически внутри server.js, если заданы:
 *   TELEGRAM_BOT_TOKEN   — токен бота от @BotFather (секрет, не коммитить)
 *   MASHINKA_ADMIN_TOKEN — тот же админ-ключ, что у server.js
 *   MASHINKA_SYNC_URL    — публичный адрес сервера, который бот покажет владельцу
 *   TELEGRAM_ADMIN_IDS   — Telegram ID владельца (через запятую) — только ему доступен бот
 *
 * Бот приватный: владелец сам добавляет и удаляет пользователей в меню /admin
 * и передаёт им код доступа. Остальные получают только сообщение, что бот приватный;
 * пока TELEGRAM_ADMIN_IDS не задан, команда /id показывает Telegram ID для настройки.
 *
 * Можно запустить и отдельно:
 *   TELEGRAM_BOT_TOKEN=... MASHINKA_SERVER_URL=http://127.0.0.1:4123 MASHINKA_ADMIN_TOKEN=... \
 *   MASHINKA_SYNC_URL=https://sync.example.com TELEGRAM_ADMIN_IDS=123456789 node bot/telegram-bot.js
 */
'use strict';

const BTN_SERVER = '📊 Статус сервера';
const BTN_SYNC = '🔄 Статус синхронизации';
const BTN_ADD = '➕ Добавить пользователя';
const BTN_DEL = '🗑 Удалить пользователя';
const BTN_CLOSE = '✖ Закрыть меню';

const ADMIN_KEYBOARD = {
  keyboard: [
    [{ text: BTN_SERVER }],
    [{ text: BTN_SYNC }],
    [{ text: BTN_ADD }, { text: BTN_DEL }],
    [{ text: BTN_CLOSE }],
  ],
  resize_keyboard: true,
  is_persistent: true,
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseIdSet(value) {
  const set = new Set();
  String(value || '').split(/[,\s]+/).forEach((s) => {
    const t = s.trim();
    if (t) set.add(t);
  });
  return set;
}

function fmtDuration(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return d + ' д ' + h + ' ч ' + m + ' мин';
  if (h > 0) return h + ' ч ' + m + ' мин';
  if (m > 0) return m + ' мин ' + (sec % 60) + ' с';
  return sec + ' с';
}

function fmtTime(ts) {
  if (!ts) return '—';
  try { return new Date(ts).toLocaleString('ru-RU'); }
  catch (e) { return new Date(ts).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'; }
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
  const adminIds = parseIdSet(opts.adminIds != null ? opts.adminIds : process.env.TELEGRAM_ADMIN_IDS);

  const apiBase = String(opts.apiBase || ('https://api.telegram.org/bot' + token)).replace(/\/+$/, '');
  let offset = 0;
  let stopped = false;
  const adminFlows = new Map(); // chatId -> состояние диалога администратора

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

  async function adminApi(method, pathname, body) {
    try {
      const res = await fetch(adminUrl + pathname, {
        method: method,
        headers: {
          'X-Mashinka-Admin': adminToken,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const json = await res.json();
      if (!res.ok || !json || !json.ok) {
        throw new Error((json && json.error) || ('HTTP ' + res.status));
      }
      return json;
    } catch (e) {
      console.warn('Admin API error: ' + ((e && e.message) || e));
      return null;
    }
  }

  async function sendText(chatId, text, replyMarkup) {
    const payload = { chat_id: chatId, text: text, disable_web_page_preview: true };
    if (replyMarkup) payload.reply_markup = replyMarkup;
    await tg('sendMessage', payload);
  }

  function isAdminUserId(fromId) {
    return adminIds.has(String(fromId));
  }

  function closeMenuKeyboard() {
    return { remove_keyboard: true };
  }

  async function showAdminServerStatus(chatId) {
    const j = await adminApi('GET', '/api/admin/status');
    if (!j) { await sendText(chatId, 'Не удалось получить статус сервера.'); return; }
    const lines = [
      '🖥 Сервер: работает',
      '⏱ Аптайм: ' + fmtDuration(j.uptimeSec),
      '👥 Пользователей: ' + j.users,
      '📄 Проектов: ' + j.projects,
      '🗑 Надгробий удалений: ' + j.deleted,
      '🤖 Telegram-бот: ' + (j.botRunning ? 'запущен' : 'не запущен'),
      '💾 Память: ' + j.memoryMB + ' МБ',
      '🕒 Время сервера: ' + fmtTime(j.serverTime),
    ];
    await sendText(chatId, lines.join('\n'));
  }

  async function showAdminSyncStatus(chatId) {
    const j = await adminApi('GET', '/api/admin/sync-status');
    if (!j) { await sendText(chatId, 'Не удалось получить статус синхронизации.'); return; }
    const lines = [
      '🔄 Статус синхронизации',
      'Пользователи: ' + j.totals.users + ' (основной + ' + (j.totals.addedUsers || 0) + ' добавленных)',
      'Проектов: ' + j.totals.projects,
      'Удалённых записей: ' + j.totals.deleted,
      '',
      '• Основной (вы): проектов ' + j.legacy.projects + ', последняя синхронизация: ' + fmtTime(j.legacy.lastSyncAt || j.legacy.lastModifiedAt),
    ];
    const users = Array.isArray(j.users) ? j.users : [];
    for (const u of users.slice(0, 25)) {
      const label = (u.name || 'Без имени') + (u.telegramId ? ' (TG ' + u.telegramId + ')' : '');
      lines.push('• ' + label + ': проектов ' + u.projects + ', последняя синхронизация: ' + fmtTime(u.lastSyncAt || u.lastModifiedAt));
    }
    if (users.length > 25) lines.push('… и ещё ' + (users.length - 25));
    await sendText(chatId, lines.join('\n'));
  }

  async function startAddUserFlow(chatId) {
    adminFlows.set(String(chatId), { type: 'add' });
    await sendText(chatId, '➕ Добавить пользователя\nОтправьте имя или @username нового пользователя (или /cancel):');
  }

  async function startDeleteUserFlow(chatId) {
    const j = await adminApi('GET', '/api/admin/users');
    if (!j) { await sendText(chatId, 'Не удалось получить список пользователей.'); return; }
    const users = Array.isArray(j.users) ? j.users : [];
    if (!users.length) {
      adminFlows.delete(String(chatId));
      await sendText(chatId, 'Пользователей для удаления нет.');
      return;
    }
    adminFlows.set(String(chatId), { type: 'deleteChoose', users: users });
    const lines = ['🗑 Удалить пользователя', 'Отправьте номер пользователя (или /cancel):', ''];
    users.forEach((u, i) => {
      lines.push((i + 1) + '. ' + (u.name || 'Без имени') + (u.telegramId ? ' (TG ' + u.telegramId + ')' : '') + (u.id ? ' [' + u.id.slice(-6) + ']' : ''));
    });
    await sendText(chatId, lines.join('\n'));
  }

  async function showAdminMenu(chatId) {
    await sendText(chatId, '🛠 Меню администратора\nВыберите действие на клавиатуре ниже.', ADMIN_KEYBOARD);
  }

  async function handleAdminAction(chatId, fromId, action) {
    if (!isAdminUserId(fromId)) {
      await sendText(chatId, 'Это приватный бот. Код доступа выдаёт владелец сервера.');
      return;
    }
    adminFlows.delete(String(chatId));
    if (action === 'menu') await showAdminMenu(chatId);
    else if (action === 'server') await showAdminServerStatus(chatId);
    else if (action === 'sync') await showAdminSyncStatus(chatId);
    else if (action === 'add') await startAddUserFlow(chatId);
    else if (action === 'del') await startDeleteUserFlow(chatId);
    else if (action === 'close') await sendText(chatId, 'Меню закрыто. Открыть снова: /admin', closeMenuKeyboard());
  }

  async function handleAdminFlow(chatId, fromId, text) {
    const key = String(chatId);
    const flow = adminFlows.get(key);
    if (!flow) return false;
    if (!isAdminUserId(fromId)) { adminFlows.delete(key); return false; }
    if (text === '/cancel') {
      adminFlows.delete(key);
      await sendText(chatId, 'Отменено.');
      return true;
    }
    if (flow.type === 'add') {
      const name = text.slice(0, 100);
      const j = await adminApi('POST', '/api/admin/users', { name: name });
      adminFlows.delete(key);
      if (!j) { await sendText(chatId, 'Не удалось создать пользователя.'); return true; }
      let out = '✅ Пользователь создан\nИмя: ' + (name || 'Без имени') + '\nКод доступа: ' + j.user.token + '\n';
      out += syncUrl ? ('Адрес сервера: ' + syncUrl + '\n') : '';
      out += '\nПередайте код и адрес пользователю — в приложении: «Проекты» → «Синхронизация».';
      await sendText(chatId, out);
      return true;
    }
    if (flow.type === 'deleteChoose') {
      const n = Number(String(text).trim());
      const users = flow.users || [];
      if (!Number.isInteger(n) || n < 1 || n > users.length) {
        await sendText(chatId, 'Введите номер из списка (1–' + users.length + ') или /cancel.');
        return true;
      }
      const user = users[n - 1];
      adminFlows.set(key, { type: 'deleteConfirm', user: user });
      await sendText(chatId, 'Удалить пользователя «' + (user.name || 'Без имени') + '»?\nЕго проекты будут удалены безвозвратно. Отправьте «да» для подтверждения или /cancel.');
      return true;
    }
    if (flow.type === 'deleteConfirm') {
      if (/^(да|yes|y|удалить)$/i.test(text)) {
        const user = flow.user;
        const j = await adminApi('DELETE', '/api/admin/users/' + encodeURIComponent(user.id) + '?confirm=1');
        adminFlows.delete(key);
        if (!j) { await sendText(chatId, 'Не удалось удалить пользователя.'); return true; }
        await sendText(chatId, '🗑 Пользователь «' + (user.name || 'Без имени') + '» удалён.');
        return true;
      }
      if (/^(нет|no|n|отмена)$/i.test(text)) {
        adminFlows.delete(key);
        await sendText(chatId, 'Отменено.');
        return true;
      }
      await sendText(chatId, 'Отправьте «да» или «нет» (или /cancel).');
      return true;
    }
    return false;
  }

  async function handleMessage(msg) {
    const chatId = msg.chat && msg.chat.id;
    const from = msg.from || {};
    if (!chatId) return;
    const text = String(msg.text || '').trim();
    if (!text) return;
    const cmd = text.split(/\s+/)[0].replace(/@.*$/, '').toLowerCase();
    const isAdmin = isAdminUserId(from.id);

    // пока владелец не задан в TELEGRAM_ADMIN_IDS — помогаем узнать его Telegram ID
    if (cmd === '/id') {
      await sendText(chatId, 'Ваш Telegram ID: ' + from.id);
      return;
    }
    if (!isAdmin) {
      if (adminIds.size === 0) {
        await sendText(chatId, 'Бот ещё не настроен. Ваш Telegram ID: ' + from.id + ' — передайте его владельцу.');
      } else if (cmd === '/start' || cmd === '/help') {
        await sendText(chatId, 'Это приватный бот. Код доступа выдаёт владелец сервера.');
      }
      return;
    }

    const adminAction = (
      cmd === '/admin' || cmd === '/menu' ? 'menu' :
      text === BTN_SERVER || /^статус сервера$/i.test(text) ? 'server' :
      text === BTN_SYNC || /^статус синхронизации$/i.test(text) ? 'sync' :
      text === BTN_ADD || /^добавить пользователя$/i.test(text) ? 'add' :
      text === BTN_DEL || /^удалить пользователя$/i.test(text) ? 'del' :
      text === BTN_CLOSE || /^закрыть меню$/i.test(text) ? 'close' : null
    );

    if (adminAction) {
      await handleAdminAction(chatId, from.id, adminAction);
      return;
    }

    if (cmd === '/start' || cmd === '/help') {
      await sendText(chatId,
        'Манускрипт — панель владельца синхронизации.\n\n' +
        '/admin — меню: статус сервера, статус синхронизации, добавить/удалить пользователя.\n' +
        '/id — ваш Telegram ID.',
        ADMIN_KEYBOARD
      );
      return;
    }

    if (await handleAdminFlow(chatId, from.id, text)) return;

    await sendText(chatId, 'Откройте меню командой /admin.');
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
