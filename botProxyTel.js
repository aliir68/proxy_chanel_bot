// ============================================================
// MTProto Proxy Bot - Cloudflare Worker
// ============================================================
// تنظیمات اصلی - اینجا مقادیر خودت رو وارد کن
// ============================================================

const CONFIG = {
  BOT_TOKEN: "",
  ADMIN_ID: 0,
  CHANNEL_ID: "@",
  KV_NAMESPACE: "PROXY_KV",
};

// ============================================================
// KV Keys
// ============================================================
const KV_KEYS = {
  PROXY_QUEUE: "proxy_queue",
  VPN_QUEUE: "vpn_queue",
  PUBLISHED: "published_all",
  SETTINGS: "bot_settings",
  STATS: "bot_stats",
};

// ============================================================
// تنظیمات پیش‌فرض
// ============================================================
const DEFAULT_SETTINGS = {
  proxy_count: 2,
  vpn_count: 1,
  interval_hours: 1,
  auto_post: true,
  last_published: null,
};

// ============================================================
// Telegram API
// ============================================================
const BASE_URL = `https://api.telegram.org/bot${CONFIG.BOT_TOKEN}`;

async function callAPI(method, params = {}) {
  const res = await fetch(`${BASE_URL}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return res.json();
}

async function sendMessage(chat_id, text, extra = {}) {
  return callAPI("sendMessage", {
    chat_id,
    text,
    parse_mode: "HTML",
    ...extra,
  });
}

async function answerCallback(callback_query_id, text = "") {
  return callAPI("answerCallbackQuery", { callback_query_id, text });
}

async function editMessage(chat_id, message_id, text, extra = {}) {
  return callAPI("editMessageText", {
    chat_id,
    message_id,
    text,
    parse_mode: "HTML",
    ...extra,
  });
}

// ============================================================
// KV Helpers
// ============================================================
async function kvGet(env, key) {
  const raw = await env[CONFIG.KV_NAMESPACE].get(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

async function kvSet(env, key, value) {
  await env[CONFIG.KV_NAMESPACE].put(key, JSON.stringify(value));
}

// ============================================================
// Settings & Stats
// ============================================================
async function getSettings(env) {
  const saved = await kvGet(env, KV_KEYS.SETTINGS);
  return { ...DEFAULT_SETTINGS, ...(saved || {}) };
}

async function saveSettings(env, settings) {
  await kvSet(env, KV_KEYS.SETTINGS, settings);
}

async function getStats(env) {
  const saved = await kvGet(env, KV_KEYS.STATS);
  return {
    total_received_proxy: 0,
    total_received_vpn: 0,
    total_duplicates_proxy: 0,
    total_duplicates_vpn: 0,
    total_published_proxy: 0,
    total_published_vpn: 0,
    first_proxy_time: null,
    last_proxy_time: null,
    ...(saved || {}),
  };
}

async function saveStats(env, stats) {
  await kvSet(env, KV_KEYS.STATS, stats);
}

// ============================================================
// Queue Helpers
// ============================================================
async function getProxyQueue(env) {
  return (await kvGet(env, KV_KEYS.PROXY_QUEUE)) || [];
}

async function saveProxyQueue(env, queue) {
  await kvSet(env, KV_KEYS.PROXY_QUEUE, queue);
}

async function getVpnQueue(env) {
  return (await kvGet(env, KV_KEYS.VPN_QUEUE)) || [];
}

async function saveVpnQueue(env, queue) {
  await kvSet(env, KV_KEYS.VPN_QUEUE, queue);
}

async function getPublished(env) {
  return (await kvGet(env, KV_KEYS.PUBLISHED)) || [];
}

async function savePublished(env, published) {
  await kvSet(env, KV_KEYS.PUBLISHED, published);
}

// ============================================================
// Proxy Parser - فقط MTProto
// ============================================================
// ============================================================
// Proxy Parser - فقط MTProto
// ============================================================
function parseProxy(text) {
  if (!text) return null;

  let cleanText = text.replace(/@\w+/g, "").trim();

  // ── لینک‌های tg:// ──
  const tgMatch = cleanText.match(/tg:\/\/proxy\?([^\s]+)/i);
  if (tgMatch) {
    const parsed = parseTgLink(tgMatch[1]);
    if (parsed) return parsed;
  }

  // ── لینک‌های https://t.me/proxy ──
  const tmMatch = cleanText.match(/https?:\/\/t\.me\/proxy\?([^\s]+)/i);
  if (tmMatch) {
    const parsed = parseTgLink(tmMatch[1]);
    if (parsed) return parsed;
  }

  // ── فرمت Server/Port/Secret ──
  const lines = cleanText
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l);

  let server = null;
  let port = null;
  let secret = null;

  for (const line of lines) {
    if (!server && /^Server\s*:?\s*/i.test(line)) {
      server = line.replace(/^Server\s*:?\s*/i, "").trim();
      continue;
    }

    if (!port && /^Port\s*:?\s*/i.test(line)) {
      const portStr = line.replace(/^Port\s*:?\s*/i, "").trim();
      if (/^\d+$/.test(portStr)) {
        port = portStr;
      }
      continue;
    }

    if (!secret && /^Secret\s*:?\s*/i.test(line)) {
      secret = line.replace(/^Secret\s*:?\s*/i, "").trim();
      if (secret.length > 10) {
        continue;
      } else {
        secret = null;
      }
    }
  }

  if (server && port && secret) {
    return { server, port, secret };
  }

  return null;
}

function parseTgLink(queryString) {
  try {
    const params = new URLSearchParams(queryString);
    const server = params.get("server");
    const port = params.get("port");
    const secret = params.get("secret");

    if (!server || !port || !secret) return null;
    if (!/^[a-zA-Z0-9\.\-_]+$/.test(server)) return null;
    if (!/^\d+$/.test(port)) return null;
    if (secret.length < 10) return null;

    return { server, port, secret };
  } catch {
    return null;
  }
}

// ============================================================
// VPN Parser - vless:// و trojan://
// ============================================================
function parseVpn(text) {
  if (!text) return null;

  // پاکسازی @ ها
  const cleanText = text.replace(/@\w+/g, "").trim();

  const vlessMatch = cleanText.match(/(vless:\/\/[^\s]+)/i);
  if (vlessMatch) return { type: "vless", uri: vlessMatch[1].trim() };

  const trojanMatch = cleanText.match(/(trojan:\/\/[^\s]+)/i);
  if (trojanMatch) return { type: "trojan", uri: trojanMatch[1].trim() };

  return null;
}

// ============================================================
// Parse Multiple Configs
// ============================================================
function parseMultiple(text) {
  if (!text) return { proxies: [], vpns: [] };

  const proxies = [];
  const vpns = [];

  // ── اول همه لینک‌های tg:// و https://t.me/proxy رو می‌گیریم ──
  const tgLinks = text.match(
    /(?:tg:\/\/proxy\?[^\s]+)|(?:https?:\/\/t\.me\/proxy\?[^\s]+)/gi
  );
  if (tgLinks) {
    for (const link of tgLinks) {
      const proxy = parseProxy(link);
      if (proxy) {
        proxies.push(proxy);
      }
    }
  }

  // ── بعد VPN‌ها ──
  const vpnMatches = text.match(/(?:vless|trojan):\/\/[^\s]+/gi);
  if (vpnMatches) {
    for (const vpn of vpnMatches) {
      vpns.push({ uri: vpn.trim() });
    }
  }

  // ── در آخر فرمت Server/Port/Secret سه‌خطی ──
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l);

  for (let i = 0; i < lines.length - 2; i++) {
    if (/^Server\s*:?\s*/i.test(lines[i])) {
      const chunkText = lines.slice(i, i + 3).join("\n");
      const proxy = parseProxy(chunkText);
      if (proxy) {
        proxies.push(proxy);
        i += 2; // skip next 2 lines
      }
    }
  }

  return { proxies, vpns };
}

// ============================================================
// Keys for Duplicate Check
// ============================================================
function proxyKey(proxy) {
  return `proxy:${proxy.server}|${proxy.port}|${proxy.secret}`;
}

function vpnKey(vpn) {
  return `vpn:${vpn.uri}`;
}

// ============================================================
// Build Links and Messages
// ============================================================
function buildProxyLink(proxy) {
  return `https://t.me/proxy?server=${proxy.server}&port=${proxy.port}&secret=${proxy.secret}`;
}

function buildProxyMessage(proxy) {
  return (
    `🔥 <b>🇮🇷proxy🇮🇷</b>\n\n` +
    `🌐 <b>Server:</b> <code>${proxy.server}</code> \n` +
    `🔌 <b>Port:</b> <code>${proxy.port}</code>\n` +
    `🔑 <b>Secret:</b> <code>${proxy.secret}</code>\n\n` +
    `🤖 آنالیز و انتشار به صورت خودکار توسط هوش مصنوعی\n\n` +
    `@proxy`
  );
}

function buildVpnMessage(vpn) {
  return (
    `🔥 <b>🇮🇷proxy🇮🇷</b>\n\n` +
    `🚀 <b>Type:</b> ${vpn.type.toUpperCase()}\n\n` +
    `🔗 <b>Config:</b>\n<code>${vpn.uri}</code>\n\n` +
    `🤖 آنالیز و انتشار به صورت خودکار توسط هوش مصنوعی\n\n` +
    `@proxy`
  );
}

// ============================================================
// Add to Queue - فقط چک تکراری در صف
// ============================================================
async function addProxies(env, proxies) {
  const queue = await getProxyQueue(env);
  const stats = await getStats(env);
  const now = new Date().toISOString();

  const queueKeys = queue.map((p) => proxyKey(p));
  const added = [];
  const duplicates = [];

  for (const proxy of proxies) {
    const key = proxyKey(proxy);
    if (queueKeys.includes(key)) {
      duplicates.push(proxy);
      stats.total_duplicates_proxy++;
    } else {
      proxy.added_at = now;
      queue.push(proxy);
      queueKeys.push(key);
      added.push(proxy);
      stats.total_received_proxy++;
      if (!stats.first_proxy_time) stats.first_proxy_time = now;
      stats.last_proxy_time = now;
    }
  }

  await Promise.all([saveProxyQueue(env, queue), saveStats(env, stats)]);
  return { added, duplicates };
}

async function addVpns(env, vpns) {
  const queue = await getVpnQueue(env);
  const stats = await getStats(env);
  const now = new Date().toISOString();

  const queueKeys = queue.map((v) => vpnKey(v));
  const added = [];
  const duplicates = [];

  for (const vpn of vpns) {
    const key = vpnKey(vpn);
    if (queueKeys.includes(key)) {
      duplicates.push(vpn);
      stats.total_duplicates_vpn++;
    } else {
      vpn.added_at = now;
      queue.push(vpn);
      queueKeys.push(key);
      added.push(vpn);
      stats.total_received_vpn++;
      if (!stats.first_proxy_time) stats.first_proxy_time = now;
      stats.last_proxy_time = now;
    }
  }

  await Promise.all([saveVpnQueue(env, queue), saveStats(env, stats)]);
  return { added, duplicates };
}

// ============================================================
// Publish Configs
// ============================================================
async function publishConfigs(env, proxyCount = null, vpnCount = null) {
  const settings = await getSettings(env);
  const pCount = proxyCount ?? settings.proxy_count;
  const vCount = vpnCount ?? settings.vpn_count;

  const proxyQueue = await getProxyQueue(env);
  const vpnQueue = await getVpnQueue(env);
  const published = await getPublished(env);
  const stats = await getStats(env);

  let proxyPublished = 0;
  let vpnPublished = 0;
  const proxyFailed = [];
  const vpnFailed = [];

  // انتشار پروکسی‌ها
  const toPublishProxies = proxyQueue.splice(0, pCount);
  for (const proxy of toPublishProxies) {
    const text = buildProxyMessage(proxy);
    const link = buildProxyLink(proxy);

    const result = await callAPI("sendMessage", {
      chat_id: CONFIG.CHANNEL_ID,
      text,
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [[{ text: "🚀 اتصال به پروکسی", url: link }]],
      },
    });

    if (result.ok) {
      proxy.published_at = new Date().toISOString();
      published.push(proxy);
      proxyPublished++;
      stats.total_published_proxy++;
    } else {
      proxyFailed.push(proxy);
    }
  }

  // انتشار VPN‌ها
  const toPublishVpns = vpnQueue.splice(0, vCount);
  for (const vpn of toPublishVpns) {
    const text = buildVpnMessage(vpn);

    const result = await callAPI("sendMessage", {
      chat_id: CONFIG.CHANNEL_ID,
      text,
      parse_mode: "HTML",
    });

    if (result.ok) {
      vpn.published_at = new Date().toISOString();
      published.push(vpn);
      vpnPublished++;
      stats.total_published_vpn++;
    } else {
      vpnFailed.push(vpn);
    }
  }

  const newProxyQueue = [...proxyFailed, ...proxyQueue];
  const newVpnQueue = [...vpnFailed, ...vpnQueue];
  settings.last_published = new Date().toISOString();

  await Promise.all([
    saveProxyQueue(env, newProxyQueue),
    saveVpnQueue(env, newVpnQueue),
    savePublished(env, published),
    saveSettings(env, settings),
    saveStats(env, stats),
  ]);

  return {
    proxy: { published: proxyPublished, failed: proxyFailed.length },
    vpn: { published: vpnPublished, failed: vpnFailed.length },
  };
}

// ============================================================
// Build Stats Message
// ============================================================
async function buildStatsMessage(env) {
  const [proxyQueue, vpnQueue, settings, stats] = await Promise.all([
    getProxyQueue(env),
    getVpnQueue(env),
    getSettings(env),
    getStats(env),
  ]);

  const lastPub = settings.last_published
    ? new Date(settings.last_published).toLocaleString("fa-IR", {
        timeZone: "Asia/Tehran",
      })
    : "هنوز منتشر نشده";

  const firstProxy = stats.first_proxy_time
    ? new Date(stats.first_proxy_time).toLocaleString("fa-IR", {
        timeZone: "Asia/Tehran",
      })
    : "-";

  const lastProxy = stats.last_proxy_time
    ? new Date(stats.last_proxy_time).toLocaleString("fa-IR", {
        timeZone: "Asia/Tehran",
      })
    : "-";

  return (
    `📊 <b>آمار ربات</b>\n\n` +
    `<b># پروکسی:</b>\n` +
    `⏳ در صف: <b>${proxyQueue.length}</b>\n` +
    `✅ منتشرشده: <b>${stats.total_published_proxy}</b>\n` +
    `♻️ تکراری‌های ردشده: <b>${stats.total_duplicates_proxy}</b>\n` +
    `📨 کل دریافتی: <b>${stats.total_received_proxy}</b>\n\n` +
    `<b># وی‌پی‌ان:</b>\n` +
    `⏳ در صف: <b>${vpnQueue.length}</b>\n` +
    `✅ منتشرشده: <b>${stats.total_published_vpn}</b>\n` +
    `♻️ تکراری‌های ردشده: <b>${stats.total_duplicates_vpn}</b>\n` +
    `📨 کل دریافتی: <b>${stats.total_received_vpn}</b>\n\n` +
    `🕒 آخرین انتشار: <b>${lastPub}</b>\n` +
    `⚙️ تنظیمات انتشار: <b>${settings.proxy_count} پروکسی + ${settings.vpn_count} VPN</b>\n` +
    `⏱ فاصله انتشار: <b>${settings.interval_hours} ساعت</b>\n` +
    `🤖 انتشار خودکار: <b>${
      settings.auto_post ? "✅ فعال" : "❌ غیرفعال"
    }</b>\n\n` +
    `📅 اولین کانفیگ: <b>${firstProxy}</b>\n` +
    `📅 آخرین کانفیگ: <b>${lastProxy}</b>`
  );
}

// ============================================================
// Keyboards
// ============================================================
function persistentKeyboard() {
  return {
    keyboard: [
      ["📊 آمار", "⚙️ تنظیمات"],
      ["📤 انتشار دستی", "📥 مشاهده صف"],
      ["⏸ خاموش/روشن خودکار", "🧹 پاکسازی صف"],
      ["ℹ️ راهنما"],
    ],
    resize_keyboard: true,
    persistent: true,
  };
}

function inlineKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "📊 آمار", callback_data: "stats" },
        { text: "⚙️ تنظیمات", callback_data: "settings" },
      ],
      [
        { text: "📤 انتشار دستی", callback_data: "publish_now" },
        { text: "📥 مشاهده صف", callback_data: "view_queue" },
      ],
      [
        { text: "⏸ خاموش/روشن خودکار", callback_data: "toggle_auto" },
        { text: "🧹 پاکسازی صف", callback_data: "clear_queue" },
      ],
      [{ text: "ℹ️ راهنما", callback_data: "help" }],
    ],
  };
}

// ============================================================
// Handle Commands
// ============================================================
async function handleCommand(env, message) {
  const text = message.text || "";
  const chatId = message.chat.id;

  if (text.startsWith("/start")) {
    await sendMessage(
      chatId,
      `👋 <b>خوش اومدی ادمین!</b>\n\n` +
        `این ربات مدیریت و انتشار خودکار MTProto Proxy و V2Ray/Trojan VPN رو انجام میده.\n\n` +
        `پروکسی‌ها و کانفیگ‌هات رو بفرست، بقیه‌اش با من! 🚀\n\n` +
        `منوی پایین همیشه در دسترسه 👇`,
      { reply_markup: persistentKeyboard() }
    );
    return;
  }

  if (text.startsWith("/help")) {
    await sendMessage(
      chatId,
      `ℹ️ <b>راهنمای دستورات:</b>\n\n` +
        `/start - منوی اصلی\n` +
        `/stats - آمار کامل\n` +
        `/queue - مشاهده صف‌ها\n` +
        `/settings - تنظیمات\n` +
        `/setproxy [عدد] - تعداد پروکسی در هر نوبت\n` +
        `/setvpn [عدد] - تعداد VPN در هر نوبت\n` +
        `/setinterval [ساعت] - فاصله انتشار\n` +
        `/autopost on|off - روشن/خاموش خودکار\n` +
        `/publish - انتشار دستی\n` +
        `/clearqueue - پاکسازی صف‌ها`
    );
    return;
  }

  if (text.startsWith("/stats")) {
    const statsMsg = await buildStatsMessage(env);
    await sendMessage(chatId, statsMsg, { reply_markup: inlineKeyboard() });
    return;
  }

  if (text.startsWith("/queue")) {
    const proxyQueue = await getProxyQueue(env);
    const vpnQueue = await getVpnQueue(env);
    await sendMessage(
      chatId,
      `📥 <b>وضعیت صف:</b>\n\n` +
        `🔐 پروکسی: <b>${proxyQueue.length}</b>\n` +
        `🚀 وی‌پی‌ان: <b>${vpnQueue.length}</b>`
    );
    return;
  }

  if (text.startsWith("/settings")) {
    const settings = await getSettings(env);
    await sendMessage(
      chatId,
      `⚙️ <b>تنظیمات فعلی:</b>\n\n` +
        `📤 پروکسی در هر نوبت: <b>${settings.proxy_count}</b>\n` +
        `📤 VPN در هر نوبت: <b>${settings.vpn_count}</b>\n` +
        `⏱ فاصله انتشار: <b>${settings.interval_hours} ساعت</b>\n` +
        `🤖 انتشار خودکار: <b>${
          settings.auto_post ? "✅ فعال" : "❌ غیرفعال"
        }</b>`
    );
    return;
  }

  if (text.startsWith("/setproxy")) {
    const num = parseInt(text.split(" ")[1]);
    if (!num || num < 0 || num > 100) {
      await sendMessage(
        chatId,
        "❌ عدد معتبر وارد کن (0 تا 100)\nمثال: /setproxy 2"
      );
      return;
    }
    const settings = await getSettings(env);
    settings.proxy_count = num;
    await saveSettings(env, settings);
    await sendMessage(
      chatId,
      `✅ تعداد پروکسی در هر نوبت به <b>${num}</b> تغییر کرد.`
    );
    return;
  }

  if (text.startsWith("/setvpn")) {
    const num = parseInt(text.split(" ")[1]);
    if (!num || num < 0 || num > 100) {
      await sendMessage(
        chatId,
        "❌ عدد معتبر وارد کن (0 تا 100)\nمثال: /setvpn 1"
      );
      return;
    }
    const settings = await getSettings(env);
    settings.vpn_count = num;
    await saveSettings(env, settings);
    await sendMessage(
      chatId,
      `✅ تعداد VPN در هر نوبت به <b>${num}</b> تغییر کرد.`
    );
    return;
  }

  if (text.startsWith("/setinterval")) {
    const hours = parseFloat(text.split(" ")[1]);
    if (!hours || hours < 0.1 || hours > 168) {
      await sendMessage(
        chatId,
        "❌ عدد معتبر وارد کن (0.1 تا 168 ساعت)\nمثال: /setinterval 1"
      );
      return;
    }
    const settings = await getSettings(env);
    settings.interval_hours = hours;
    await saveSettings(env, settings);
    await sendMessage(
      chatId,
      `✅ فاصله انتشار به <b>${hours} ساعت</b> تغییر کرد.`
    );
    return;
  }

  if (text.startsWith("/autopost")) {
    const value = text.split(" ")[1]?.toLowerCase();
    if (!["on", "off"].includes(value)) {
      await sendMessage(chatId, "❌ فرمت: /autopost on یا /autopost off");
      return;
    }
    const settings = await getSettings(env);
    settings.auto_post = value === "on";
    await saveSettings(env, settings);
    await sendMessage(
      chatId,
      `✅ انتشار خودکار <b>${value === "on" ? "فعال ✅" : "غیرفعال ❌"}</b> شد.`
    );
    return;
  }

  if (text.startsWith("/publish")) {
    const result = await publishConfigs(env);
    let msg = "";
    if (result.proxy.published === 0 && result.vpn.published === 0) {
      msg = `📭 صف‌ها خالی هستند، چیزی برای انتشار نبود.`;
    } else {
      msg = `✅ <b>انتشار انجام شد:</b>\n\n`;
      if (result.proxy.published > 0)
        msg += `🔐 پروکسی: <b>${result.proxy.published}</b>\n`;
      if (result.vpn.published > 0)
        msg += `🚀 VPN: <b>${result.vpn.published}</b>\n`;
      if (result.proxy.failed > 0 || result.vpn.failed > 0) {
        msg += `\n⚠️ ناموفق: پروکسی ${result.proxy.failed} | VPN ${result.vpn.failed}`;
      }
    }
    await sendMessage(chatId, msg);
    return;
  }

  if (text.startsWith("/clearqueue")) {
    const proxyQueue = await getProxyQueue(env);
    const vpnQueue = await getVpnQueue(env);
    await saveProxyQueue(env, []);
    await saveVpnQueue(env, []);
    await sendMessage(
      chatId,
      `🧹 صف‌ها پاکسازی شدند.\n\n` +
        `🔐 پروکسی: <b>${proxyQueue.length}</b> حذف شد\n` +
        `🚀 VPN: <b>${vpnQueue.length}</b> حذف شد`
    );
    return;
  }
}

// ============================================================
// Handle Menu Buttons
// ============================================================
async function handleMenuButton(env, message) {
  const text = message.text;
  const chatId = message.chat.id;

  switch (text) {
    case "📊 آمار": {
      const statsMsg = await buildStatsMessage(env);
      await sendMessage(chatId, statsMsg, { reply_markup: inlineKeyboard() });
      return true;
    }
    case "⚙️ تنظیمات": {
      const settings = await getSettings(env);
      await sendMessage(
        chatId,
        `⚙️ <b>تنظیمات فعلی:</b>\n\n` +
          `📤 پروکسی در هر نوبت: <b>${settings.proxy_count}</b>\n` +
          `📤 VPN در هر نوبت: <b>${settings.vpn_count}</b>\n` +
          `⏱ فاصله انتشار: <b>${settings.interval_hours} ساعت</b>\n` +
          `🤖 انتشار خودکار: <b>${settings.auto_post ? "✅" : "❌"}</b>\n\n` +
          `برای تغییر:\n/setproxy [عدد] | /setvpn [عدد] | /setinterval [ساعت]`
      );
      return true;
    }
    case "📤 انتشار دستی": {
      const result = await publishConfigs(env);
      let msg = "";
      if (result.proxy.published === 0 && result.vpn.published === 0) {
        msg = `📭 صف‌ها خالی هستند.`;
      } else {
        msg = `✅ منتشر شد:\n🔐 پروکسی: ${result.proxy.published}\n🚀 VPN: ${result.vpn.published}`;
        if (result.proxy.failed > 0 || result.vpn.failed > 0) {
          msg += `\n⚠️ ناموفق: ${result.proxy.failed + result.vpn.failed}`;
        }
      }
      await sendMessage(chatId, msg);
      return true;
    }
    case "📥 مشاهده صف": {
      const proxyQueue = await getProxyQueue(env);
      const vpnQueue = await getVpnQueue(env);

      let msg = `📥 <b>صف‌های فعلی:</b>\n\n`;
      msg += `🔐 <b>پروکسی (${proxyQueue.length}):</b>\n`;
      if (proxyQueue.length > 0) {
        proxyQueue.slice(0, 5).forEach((p, i) => {
          msg += `${i + 1}. <code>${p.server}:${p.port}</code>\n`;
        });
        if (proxyQueue.length > 5)
          msg += `... و ${proxyQueue.length - 5} مورد دیگر\n`;
      } else {
        msg += `(خالی)\n`;
      }

      msg += `\n🚀 <b>VPN (${vpnQueue.length}):</b>\n`;
      if (vpnQueue.length > 0) {
        vpnQueue.slice(0, 5).forEach((v, i) => {
          const short = v.uri.substring(0, 40);
          msg += `${i + 1}. <code>${short}...</code>\n`;
        });
        if (vpnQueue.length > 5)
          msg += `... و ${vpnQueue.length - 5} مورد دیگر\n`;
      } else {
        msg += `(خالی)\n`;
      }

      await sendMessage(chatId, msg);
      return true;
    }
    case "⏸ خاموش/روشن خودکار": {
      const settings = await getSettings(env);
      settings.auto_post = !settings.auto_post;
      await saveSettings(env, settings);
      await sendMessage(
        chatId,
        `🤖 انتشار خودکار <b>${
          settings.auto_post ? "فعال ✅" : "غیرفعال ❌"
        }</b> شد.`
      );
      return true;
    }
    case "🧹 پاکسازی صف": {
      const proxyQueue = await getProxyQueue(env);
      const vpnQueue = await getVpnQueue(env);
      await sendMessage(
        chatId,
        `🧹 آیا مطمئنی که می‌خوای صف‌ها رو پاک کنی?\n\n` +
          `🔐 پروکسی: <b>${proxyQueue.length}</b>\n` +
          `🚀 VPN: <b>${vpnQueue.length}</b>`,
        {
          reply_markup: {
            inline_keyboard: [
              [
                { text: "✅ بله، پاک کن", callback_data: "confirm_clear" },
                { text: "❌ انصراف", callback_data: "cancel_clear" },
              ],
            ],
          },
        }
      );
      return true;
    }
    case "ℹ️ راهنما": {
      await sendMessage(
        chatId,
        `ℹ️ <b>راهنمای استفاده:</b>\n\n` +
          `<b>فرمت‌های پشتیبانی‌شده:</b>\n\n` +
          `<b># پروکسی:</b>\n` +
          `• Server: ... / Port: ... / Secret: ...\n` +
          `• https://t.me/proxy?server=...&port=...&secret=...\n` +
          `• tg://proxy?server=...&port=...&secret=...\n\n` +
          `<b># VPN:</b>\n` +
          `• vless://...\n` +
          `• trojan://...\n\n` +
          `می‌تونی چند کانفیگ رو توی یک پیام بفرستی، خودکار تشخیص داده میشن.\n\n` +
          `<b>دستورات:</b>\n` +
          `/setproxy [عدد] - تعداد پروکسی در هر نوبت\n` +
          `/setvpn [عدد] - تعداد VPN در هر نوبت\n` +
          `/setinterval [ساعت] - فاصله انتشار\n` +
          `/autopost on|off - روشن/خاموش خودکار\n` +
          `/publish - انتشار دستی\n` +
          `/clearqueue - پاکسازی صف‌ها`
      );
      return true;
    }
    default:
      return false;
  }
}

// ============================================================
// Handle Callback Queries
// ============================================================
async function handleCallback(env, callbackQuery) {
  const data = callbackQuery.data;
  const chatId = callbackQuery.message.chat.id;
  const messageId = callbackQuery.message.message_id;

  await answerCallback(callbackQuery.id);

  if (data === "stats") {
    const statsMsg = await buildStatsMessage(env);
    await editMessage(chatId, messageId, statsMsg, {
      reply_markup: inlineKeyboard(),
    });
    return;
  }

  if (data === "settings") {
    const settings = await getSettings(env);
    await editMessage(
      chatId,
      messageId,
      `⚙️ <b>تنظیمات فعلی:</b>\n\n` +
        `📤 پروکسی در هر نوبت: <b>${settings.proxy_count}</b>\n` +
        `📤 VPN در هر نوبت: <b>${settings.vpn_count}</b>\n` +
        `⏱ فاصله انتشار: <b>${settings.interval_hours} ساعت</b>\n` +
        `🤖 انتشار خودکار: <b>${settings.auto_post ? "✅" : "❌"}</b>\n\n` +
        `برای تغییر:\n/setproxy | /setvpn | /setinterval | /autopost`,
      { reply_markup: inlineKeyboard() }
    );
    return;
  }

  if (data === "publish_now") {
    const result = await publishConfigs(env);
    let msg;
    if (result.proxy.published === 0 && result.vpn.published === 0) {
      msg = `📭 صف‌ها خالی هستند.`;
    } else {
      msg = `✅ منتشر شد:\n🔐 پروکسی: ${result.proxy.published}\n🚀 VPN: ${result.vpn.published}`;
      if (result.proxy.failed > 0 || result.vpn.failed > 0) {
        msg += `\n⚠️ ناموفق: ${result.proxy.failed + result.vpn.failed}`;
      }
    }
    await editMessage(chatId, messageId, msg, {
      reply_markup: inlineKeyboard(),
    });
    return;
  }

  if (data === "view_queue") {
    const proxyQueue = await getProxyQueue(env);
    const vpnQueue = await getVpnQueue(env);

    let msg = `📥 <b>صف‌های فعلی:</b>\n\n`;
    msg += `🔐 <b>پروکسی (${proxyQueue.length}):</b>\n`;
    if (proxyQueue.length > 0) {
      proxyQueue.slice(0, 5).forEach((p, i) => {
        msg += `${i + 1}. <code>${p.server}:${p.port}</code>\n`;
      });
      if (proxyQueue.length > 5)
        msg += `... و ${proxyQueue.length - 5} مورد دیگر\n`;
    } else {
      msg += `(خالی)\n`;
    }

    msg += `\n🚀 <b>VPN (${vpnQueue.length}):</b>\n`;
    if (vpnQueue.length > 0) {
      vpnQueue.slice(0, 5).forEach((v, i) => {
        const short = v.uri.substring(0, 40);
        msg += `${i + 1}. <code>${short}...</code>\n`;
      });
      if (vpnQueue.length > 5)
        msg += `... و ${vpnQueue.length - 5} مورد دیگر\n`;
    } else {
      msg += `(خالی)\n`;
    }

    await editMessage(chatId, messageId, msg, {
      reply_markup: inlineKeyboard(),
    });
    return;
  }

  if (data === "toggle_auto") {
    const settings = await getSettings(env);
    settings.auto_post = !settings.auto_post;
    await saveSettings(env, settings);
    await editMessage(
      chatId,
      messageId,
      `🤖 انتشار خودکار <b>${
        settings.auto_post ? "فعال ✅" : "غیرفعال ❌"
      }</b> شد.`,
      { reply_markup: inlineKeyboard() }
    );
    return;
  }

  if (data === "clear_queue") {
    const proxyQueue = await getProxyQueue(env);
    const vpnQueue = await getVpnQueue(env);
    await editMessage(
      chatId,
      messageId,
      `🧹 آیا مطمئنی؟\n\n🔐 پروکسی: ${proxyQueue.length}\n🚀 VPN: ${vpnQueue.length}`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: "✅ بله", callback_data: "confirm_clear" },
              { text: "❌ انصراف", callback_data: "cancel_clear" },
            ],
          ],
        },
      }
    );
    return;
  }

  if (data === "confirm_clear") {
    const proxyQueue = await getProxyQueue(env);
    const vpnQueue = await getVpnQueue(env);
    const pCount = proxyQueue.length;
    const vCount = vpnQueue.length;
    await saveProxyQueue(env, []);
    await saveVpnQueue(env, []);
    await editMessage(
      chatId,
      messageId,
      `🧹 صف‌ها پاکسازی شدند.\n\n🔐 پروکسی: ${pCount}\n🚀 VPN: ${vCount}`,
      { reply_markup: inlineKeyboard() }
    );
    return;
  }

  if (data === "cancel_clear") {
    await editMessage(chatId, messageId, `❌ عملیات لغو شد.`, {
      reply_markup: inlineKeyboard(),
    });
    return;
  }

  if (data === "help") {
    await editMessage(
      chatId,
      messageId,
      `ℹ️ <b>راهنمای استفاده:</b>\n\n` +
        `<b>فرمت‌های پشتیبانی‌شده:</b>\n\n` +
        `<b># پروکسی:</b>\n` +
        `• Server: ... / Port: ... / Secret: ...\n` +
        `• https://t.me/proxy?...\n` +
        `• tg://proxy?...\n\n` +
        `<b># VPN:</b>\n` +
        `• vless://...\n` +
        `• trojan://...\n\n` +
        `می‌تونی چند کانفیگ رو توی یک پیام بفرستی.\n\n` +
        `/setproxy | /setvpn | /setinterval | /autopost | /publish`,
      { reply_markup: inlineKeyboard() }
    );
    return;
  }
}

// ============================================================
// Handle Incoming Message
// ============================================================
async function handleMessage(env, message) {
  const chatId = message.chat.id;
  const text = message.text || message.caption || "";

  // فقط ادمین
  if (message.from.id !== CONFIG.ADMIN_ID) return;

  // دستورات
  if (text.startsWith("/")) {
    await handleCommand(env, message);
    return;
  }

  // دکمه‌های منو
  const isMenuButton = await handleMenuButton(env, message);
  if (isMenuButton) return;

  // پارس چند کانفیگ از متن پیام
  const parsed = parseMultiple(text);

  if (parsed.proxies.length === 0 && parsed.vpns.length === 0) {
    await sendMessage(
      chatId,
      `❓ هیچ کانفیگی شناسایی نشد.\n\n` +
        `<b>فرمت‌های پشتیبانی‌شده:</b>\n\n` +
        `<b># پروکسی:</b>\n` +
        `• Server: ... / Port: ... / Secret: ...\n` +
        `• https://t.me/proxy?...\n` +
        `• tg://proxy?...\n\n` +
        `<b># VPN:</b>\n` +
        `• vless://...\n` +
        `• trojan://...`
    );
    return;
  }

  // افزودن پروکسی‌ها
  let proxyMsg = "";
  if (parsed.proxies.length > 0) {
    const proxyResult = await addProxies(env, parsed.proxies);
    if (proxyResult.added.length > 0) {
      proxyMsg += `✅ <b>${proxyResult.added.length} پروکسی</b> اضافه شد\n`;
    }
    if (proxyResult.duplicates.length > 0) {
      proxyMsg += `⚠️ <b>${proxyResult.duplicates.length} پروکسی</b> تکراری بودند\n`;
    }
  }

  // افزودن VPN‌ها
  let vpnMsg = "";
  if (parsed.vpns.length > 0) {
    const vpnResult = await addVpns(env, parsed.vpns);
    if (vpnResult.added.length > 0) {
      vpnMsg += `✅ <b>${vpnResult.added.length} VPN</b> اضافه شد\n`;
    }
    if (vpnResult.duplicates.length > 0) {
      vpnMsg += `⚠️ <b>${vpnResult.duplicates.length} VPN</b> تکراری بودند\n`;
    }
  }

  const proxyQueue = await getProxyQueue(env);
  const vpnQueue = await getVpnQueue(env);

  await sendMessage(
    chatId,
    `📥 <b>نتیجه دریافت:</b>\n\n` +
      proxyMsg +
      vpnMsg +
      `\n📊 <b>وضعیت صف:</b>\n` +
      `🔐 پروکسی: <b>${proxyQueue.length}</b>\n` +
      `🚀 VPN: <b>${vpnQueue.length}</b>`
  );
}

// ============================================================
// Scheduled (Cron) Handler
// ============================================================
async function handleScheduled(env) {
  const settings = await getSettings(env);
  if (!settings.auto_post) return;

  const result = await publishConfigs(env);

  if (result.proxy.published > 0 || result.vpn.published > 0) {
    let msg = `🕒 <b>انتشار خودکار انجام شد</b>\n\n`;
    if (result.proxy.published > 0)
      msg += `✅ پروکسی: <b>${result.proxy.published}</b>\n`;
    if (result.vpn.published > 0)
      msg += `✅ VPN: <b>${result.vpn.published}</b>\n`;
    if (result.proxy.failed > 0 || result.vpn.failed > 0) {
      msg += `\n⚠️ ناموفق: پروکسی ${result.proxy.failed} | VPN ${result.vpn.failed}`;
    }
    await sendMessage(CONFIG.ADMIN_ID, msg);
  } else {
    await sendMessage(
      CONFIG.ADMIN_ID,
      `🕒 انتشار خودکار اجرا شد ولی صف‌ها خالی بودند.`
    );
  }
}

// ============================================================
// Main Worker Handler
// ============================================================
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/setup-webhook") {
      const workerUrl = `${url.origin}/webhook`;
      const result = await callAPI("setWebhook", { url: workerUrl });
      return new Response(JSON.stringify(result), {
        headers: { "Content-Type": "application/json" },
      });
    }

    if (request.method !== "POST") {
      return new Response("MTProto Proxy & V2Ray Bot is running! 🚀", {
        status: 200,
      });
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("Bad Request", { status: 400 });
    }

    try {
      if (update.callback_query) {
        if (update.callback_query.from.id === CONFIG.ADMIN_ID) {
          await handleCallback(env, update.callback_query);
        }
        return new Response("OK", { status: 200 });
      }

      if (update.message) {
        await handleMessage(env, update.message);
        return new Response("OK", { status: 200 });
      }

      return new Response("OK", { status: 200 });
    } catch (err) {
      console.error("Error handling update:", err);
      try {
        await sendMessage(
          CONFIG.ADMIN_ID,
          `🚨 خطای داخلی:\n<code>${err.message}</code>`
        );
      } catch {}
      return new Response("Internal Error", { status: 500 });
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(handleScheduled(env));
  },
};

// v1 org
