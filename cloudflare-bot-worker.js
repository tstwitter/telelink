/**
 * Worker instantâneo da Central de Links (Telelink v2).
 * Arquivo único, zero dependências externas — pronto para colar no painel da Cloudflare.
 *
 * Bindings necessários:
 * - DESTINOS_KV (KV Namespace)
 * - DB (D1 telelink-metrics)
 *
 * Variáveis/Secrets:
 * - TELEGRAM_BOT_TOKEN (obrigatório)
 * - TELEGRAM_ADMIN_ID (obrigatório)
 * - TELEGRAM_CHANNEL_ID (opcional, recomendado para relatórios e alertas)
 * - WEBHOOK_SECRET (opcional; se ausente, /ativarseguranca gera automaticamente via SHA-256)
 * - STATS_TOKEN (opcional; libera GET /config autenticado via Bearer)
 */

const PUBLIC_BASE_URL = "https://tstwitter.github.io/telelink/";
const DEFAULT_TEMPLATE = "https://t.me/Islandclub_bot?start={nome}";
const DAY_MS = 86_400_000;
const SP_OFFSET_MS = 3 * 60 * 60 * 1000;
const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TEMPLATE_TOKEN_RE = /\{(nome|bot)\}/gi;

const RESERVED_PATHS = new Set([
  "",
  "api",
  "go",
  "config",
  "webhook",
  "setup-webhook",
  "health",
  "robots.txt",
  "favicon.ico"
]);

const FORBIDDEN_NAMES = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "todos",
  "all",
  "sempasta",
  ...RESERVED_PATHS
]);

function isValidLinkName(value) {
  return typeof value === "string" && NAME_RE.test(value) && !FORBIDDEN_NAMES.has(value.toLowerCase());
}

function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

const BOT_UA_RE =
  /\b(twitterbot|telegrambot|facebookexternalhit|facebot|whatsapp|discordbot|slackbot|googlebot|bingbot|applebot|yandexbot|baiduspider|duckduckbot|linkedinbot|pinterest|bytespider|petalbot|semrushbot|ahrefsbot|mj12bot|dotbot|gptbot|claudebot|oai-searchbot|crawler|spider|headlesschrome|phantomjs|lighthouse|uptime|pingdom|datadog)\b|^(curl|wget|python-requests|python-urllib|go-http-client|httpie|axios|node-fetch|undici|libwww-perl)\b/i;

const DEFAULT_GRUPOS = {
  Trans: [
    "sinfuldolls", "Centraldoll_", "Radartrans", "anatrans_fc", "transpopts",
    "Feedcherry", "ts_profana", "noticiapink", "MidiasTS", "transpicybr",
    "latinatgfever", "Trannylatinas", "brdolllust", "latinastranny",
    "latinasTSx", "hottbrazilians", "brtgirlsecrets", "transyula",
    "fofocasreservadas", "trannybia"
  ],
  vazados: [
    "boletimvelvet", "midiasemfiltro", "portalsigiloso",
    "fofocareservada", "alertaprivado"
  ],
  Cuck: [
    "papodecasados", "cucknewsbr", "bastidorescuck",
    "cornosbrs", "radardoscorno"
  ]
};

const DEFAULT_LOOSE_KEYS = [
  "hubTS", "hub", "vdfamous", "hubot", "juhjapinha", "transofc"
];

function buildDefaultDestinos() {
  const keys = [
    ...DEFAULT_LOOSE_KEYS,
    ...Object.values(DEFAULT_GRUPOS).flat()
  ];
  const map = {};
  for (const key of keys) {
    map[key] = expandDestination(DEFAULT_TEMPLATE, key);
  }
  return map;
}

const DEFAULT_DESTINOS = buildDefaultDestinos();

const DEFAULT_META = {
  globalTemplate: DEFAULT_TEMPLATE,
  folderTemplates: {
    Trans: DEFAULT_TEMPLATE,
    vazados: DEFAULT_TEMPLATE,
    Cuck: DEFAULT_TEMPLATE
  }
};

function hasOwn(obj, key) {
  return obj != null && Object.prototype.hasOwnProperty.call(obj, key);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function decodeHtmlEntities(value) {
  return String(value ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const bufA = enc.encode(String(a || ""));
  const bufB = enc.encode(String(b || ""));
  const len = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < len; i++) {
    diff |= (bufA[i] || 0) ^ (bufB[i] || 0);
  }
  return diff === 0 && bufA.length > 0;
}

function expandDestination(template, key) {
  return String(template || "").trim().replace(TEMPLATE_TOKEN_RE, key);
}

function validDestination(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048 || /[\s\\]/.test(trimmed)) return false;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed.charCodeAt(i) < 32) return false;
  }
  try {
    if (!trimmed.startsWith("https://t.me/")) return false;
    const url = new URL(trimmed);
    return (
      url.protocol === "https:" &&
      url.hostname === "t.me" &&
      !url.port &&
      !url.username &&
      !url.password &&
      url.pathname !== "/" &&
      url.pathname.length > 1
    );
  } catch {
    return false;
  }
}

function resolveKeyCaseInsensitive(destinos, key) {
  if (!NAME_RE.test(key)) return null;
  if (hasOwn(destinos, key)) return key;
  const lower = key.toLowerCase();
  for (const existing of Object.keys(destinos)) {
    if (existing.toLowerCase() === lower) return existing;
  }
  return null;
}

function resolveFolderName(grupos, input) {
  if (hasOwn(grupos, input)) return input;
  const lower = String(input || "").toLowerCase();
  for (const folder of Object.keys(grupos)) {
    if (folder.toLowerCase() === lower) return folder;
  }
  return null;
}

function isAutomatedRequest(request) {
  if (request.method !== "GET") return true;
  const purpose = (
    request.headers.get("sec-purpose") ||
    request.headers.get("purpose") ||
    request.headers.get("x-moz") ||
    ""
  ).toLowerCase();
  if (purpose.includes("prefetch") || purpose.includes("preview") || purpose.includes("prerender")) {
    return true;
  }
  const ua = request.headers.get("user-agent") || "";
  if (ua && BOT_UA_RE.test(ua)) return true;
  return false;
}

function cloneDefaults() {
  const grupos = {};
  for (const [name, list] of Object.entries(DEFAULT_GRUPOS)) {
    grupos[name] = [...list];
  }
  return {
    destinos: { ...DEFAULT_DESTINOS },
    grupos,
    meta: {
      globalTemplate: DEFAULT_META.globalTemplate,
      folderTemplates: { ...DEFAULT_META.folderTemplates }
    }
  };
}

function sanitizeConfig(savedDestinos, savedGrupos, savedMeta) {
  const defaults = cloneDefaults();
  const destinos =
    savedDestinos && typeof savedDestinos === "object" && !Array.isArray(savedDestinos)
      ? { ...savedDestinos }
      : defaults.destinos;
  const grupos =
    savedGrupos && typeof savedGrupos === "object" && !Array.isArray(savedGrupos)
      ? Object.fromEntries(
          Object.entries(savedGrupos).map(([name, list]) => [
            name,
            Array.isArray(list) ? [...list] : []
          ])
        )
      : defaults.grupos;
  const meta =
    savedMeta && typeof savedMeta === "object" && !Array.isArray(savedMeta)
      ? {
          globalTemplate: typeof savedMeta.globalTemplate === "string" ? savedMeta.globalTemplate : null,
          folderTemplates:
            savedMeta.folderTemplates && typeof savedMeta.folderTemplates === "object"
              ? { ...savedMeta.folderTemplates }
              : {}
        }
      : defaults.meta;
  return { destinos, grupos, meta };
}

async function getDestinos(env) {
  const saved = await env.DESTINOS_KV.get("config_destinos", { type: "json" });
  if (saved && typeof saved === "object" && !Array.isArray(saved)) return saved;
  return { ...DEFAULT_DESTINOS };
}

async function getConfig(env) {
  const [savedDestinos, savedGrupos, savedMeta] = await Promise.all([
    env.DESTINOS_KV.get("config_destinos", { type: "json" }),
    env.DESTINOS_KV.get("config_grupos", { type: "json" }),
    env.DESTINOS_KV.get("config_meta", { type: "json" })
  ]);
  return sanitizeConfig(savedDestinos, savedGrupos, savedMeta);
}

async function saveConfig(env, config) {
  await Promise.all([
    env.DESTINOS_KV.put("config_destinos", JSON.stringify(config.destinos)),
    env.DESTINOS_KV.put("config_grupos", JSON.stringify(config.grupos)),
    env.DESTINOS_KV.put("config_meta", JSON.stringify(config.meta || { globalTemplate: null, folderTemplates: {} }))
  ]);
}

async function deriveWebhookSecret(env) {
  const explicit = String(env.WEBHOOK_SECRET || "").trim();
  if (explicit) return explicit;
  const token = String(env.TELEGRAM_BOT_TOKEN || "").trim();
  if (!token) return "";
  const data = new TextEncoder().encode(`telelink-webhook-v2:${token}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

async function isWebhookSecretEnforced(env) {
  if (String(env.WEBHOOK_SECRET || "").trim()) return true;
  if (!env.DESTINOS_KV) return false;
  return (await env.DESTINOS_KV.get("webhook_secret_enabled")) === "1";
}

function publicLink(key) {
  return `${PUBLIC_BASE_URL}?bot=${encodeURIComponent(key)}`;
}

function shortLink(origin, key) {
  return origin ? `${origin}/${encodeURIComponent(key)}` : "";
}

function inferFolderTemplate(config, folder) {
  const saved = config.meta?.folderTemplates?.[folder];
  if (saved) return saved;
  const members = (config.grupos[folder] || []).filter(key => hasOwn(config.destinos, key));
  if (members.length) {
    const firstKey = members[0];
    const firstUrl = config.destinos[firstKey];
    try {
      const parsed = new URL(firstUrl);
      if (parsed.searchParams.get("start") === firstKey) {
        parsed.searchParams.delete("start");
        const base = parsed.toString();
        const sep = base.includes("?") ? "&" : "?";
        return `${base}${sep}start={nome}`;
      }
    } catch {
      // ignore
    }
    if (members.every(k => config.destinos[k] === firstUrl)) {
      return firstUrl;
    }
  }
  return config.meta?.globalTemplate || null;
}

function summarizeDestinations(destinos, keys) {
  const buckets = new Map();
  for (const key of keys) {
    const dest = destinos[key];
    if (!dest) continue;
    let label = dest;
    try {
      const parsed = new URL(dest);
      if (parsed.searchParams.get("start") === key) {
        parsed.searchParams.delete("start");
        const base = parsed.toString();
        const sep = base.includes("?") ? "&" : "?";
        label = `${base}${sep}start={nome}`;
      }
    } catch {
      // keep raw
    }
    buckets.set(label, (buckets.get(label) || 0) + 1);
  }
  return [...buckets.entries()].sort((a, b) => b[1] - a[1]);
}

function saoPauloDayStart(now = Date.now()) {
  const local = new Date(now - SP_OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 3);
}

function formatSaoPauloDate(ts = Date.now()) {
  const local = new Date(ts - SP_OFFSET_MS);
  const dd = String(local.getUTCDate()).padStart(2, "0");
  const mm = String(local.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = local.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function rangeFor(period, now = Date.now()) {
  const normalized = String(period || "hoje").toLowerCase();
  const today = saoPauloDayStart(now);
  if (normalized === "hoje" || normalized === "today") {
    return { key: "hoje", start: today, end: now, label: "hoje" };
  }
  if (normalized === "ontem" || normalized === "yesterday") {
    return { key: "ontem", start: today - DAY_MS, end: today, label: "ontem" };
  }
  if (normalized === "7d") {
    return { key: "7d", start: today - 6 * DAY_MS, end: now, label: "últimos 7 dias" };
  }
  if (normalized === "30d") {
    return { key: "30d", start: today - 29 * DAY_MS, end: now, label: "últimos 30 dias" };
  }
  return null;
}

function formatNumber(value) {
  return new Intl.NumberFormat("pt-BR").format(value || 0);
}

function formatDelta(current, previous) {
  if (!previous && !current) return "estável";
  if (!previous && current > 0) return "novo";
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct > 0) return `▲ +${pct}%`;
  if (pct < 0) return `▼ ${pct}%`;
  return "0%";
}

function renderBar(value, max, width = 8) {
  if (!max || !value) return "░".repeat(width);
  const filled = Math.max(1, Math.round((value / max) * width));
  return "█".repeat(filled) + "░".repeat(Math.max(0, width - filled));
}

function medalFor(index) {
  if (index === 0) return "🥇";
  if (index === 1) return "🥈";
  if (index === 2) return "🥉";
  return `${index + 1}.`;
}

async function readCounts(env, range) {
  if (!env.DB) return {};
  const result = await env.DB.prepare(
    "SELECT bot, COUNT(*) AS clicks FROM click_events WHERE occurred_at >= ?1 AND occurred_at < ?2 GROUP BY bot ORDER BY clicks DESC"
  ).bind(range.start, range.end).all();
  return Object.fromEntries((result.results || []).map(row => [String(row.bot), Number(row.clicks)]));
}

async function readDailySeries(env, days = 14, now = Date.now()) {
  const todayStart = saoPauloDayStart(now);
  const start = todayStart - (days - 1) * DAY_MS;
  const buckets = [];
  for (let i = 0; i < days; i++) {
    const dayStart = start + i * DAY_MS;
    buckets.push({
      date: formatSaoPauloDate(dayStart + 60_000).slice(0, 5),
      dayStart,
      clicks: 0
    });
  }
  if (!env.DB) return buckets;
  const result = await env.DB.prepare(
    "SELECT CAST((occurred_at - ?1) / ?2 AS INTEGER) AS day_idx, COUNT(*) AS clicks " +
      "FROM click_events WHERE occurred_at >= ?1 AND occurred_at < ?3 GROUP BY day_idx ORDER BY day_idx ASC"
  ).bind(start, DAY_MS, now).all();
  for (const row of result.results || []) {
    const idx = Number(row.day_idx);
    if (idx >= 0 && idx < buckets.length) {
      buckets[idx].clicks = Number(row.clicks || 0);
    }
  }
  return buckets;
}

function validateFullConfigPayload(payload) {
  if (!payload || typeof payload !== "object") {
    return { ok: false, error: "Payload inválido." };
  }
  if (!payload.destinos || typeof payload.destinos !== "object" || Array.isArray(payload.destinos)) {
    return { ok: false, error: "Objeto 'destinos' é obrigatório." };
  }
  const destinos = {};
  const seenLower = new Set();
  for (const [rawKey, rawDest] of Object.entries(payload.destinos)) {
    const key = String(rawKey).trim();
    if (!isValidLinkName(key)) {
      return { ok: false, error: `Nome de link inválido ou reservado: ${key}` };
    }
    const lower = key.toLowerCase();
    if (seenLower.has(lower)) {
      return { ok: false, error: `Link duplicado (maiúsculas/minúsculas): ${key}` };
    }
    seenLower.add(lower);
    const expanded = expandDestination(rawDest, key);
    if (!validDestination(expanded)) {
      return { ok: false, error: `Destino inválido para '${key}'. Use https://t.me/...` };
    }
    destinos[key] = expanded;
  }

  const grupos = {};
  const rawGrupos = payload.grupos && typeof payload.grupos === "object" && !Array.isArray(payload.grupos)
    ? payload.grupos
    : {};
  const assigned = new Set();
  for (const [rawFolder, rawMembers] of Object.entries(rawGrupos)) {
    const folder = String(rawFolder).trim();
    if (!isValidLinkName(folder)) {
      return { ok: false, error: `Nome de pasta inválido ou reservado: ${folder}` };
    }
    if (!Array.isArray(rawMembers)) {
      return { ok: false, error: `Lista inválida para pasta: ${folder}` };
    }
    const cleanMembers = [];
    for (const m of rawMembers) {
      const k = String(m).trim();
      if (hasOwn(destinos, k) && !assigned.has(k)) {
        cleanMembers.push(k);
        assigned.add(k);
      }
    }
    grupos[folder] = cleanMembers;
  }

  const rawMeta = payload.meta && typeof payload.meta === "object" ? payload.meta : {};
  const folderTemplates = {};
  if (rawMeta.folderTemplates && typeof rawMeta.folderTemplates === "object") {
    for (const [folder, tpl] of Object.entries(rawMeta.folderTemplates)) {
      if (hasOwn(grupos, folder) && typeof tpl === "string" && tpl.trim()) {
        folderTemplates[folder] = tpl.trim();
      }
    }
  }
  const meta = {
    globalTemplate: typeof rawMeta.globalTemplate === "string" && rawMeta.globalTemplate.trim()
      ? rawMeta.globalTemplate.trim()
      : null,
    folderTemplates
  };

  return { ok: true, config: { destinos, grupos, meta } };
}

async function handleAdminApi(request, env, url) {
  const apiHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, PUT, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow"
  };

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: apiHeaders });
  }

  const requiredToken = String(env.ADMIN_API_TOKEN || env.STATS_TOKEN || "").trim();
  const auth = request.headers.get("authorization") || "";
  const provided = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!requiredToken || !timingSafeEqual(provided, requiredToken)) {
    return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
      status: 401,
      headers: apiHeaders
    });
  }

  if (url.pathname === "/api/state" && request.method === "GET") {
    const now = Date.now();
    const [config, today, yesterday, d7, d30, dailySeries] = await Promise.all([
      getConfig(env),
      readCounts(env, rangeFor("hoje", now)),
      readCounts(env, rangeFor("ontem", now)),
      readCounts(env, rangeFor("7d", now)),
      readCounts(env, rangeFor("30d", now)),
      readDailySeries(env, 14, now)
    ]);
    return new Response(
      JSON.stringify({
        ok: true,
        config,
        stats: { today, yesterday, d7, d30, dailySeries },
        publicBaseUrl: PUBLIC_BASE_URL,
        workerOrigin: url.origin,
        timestamp: now
      }),
      { headers: apiHeaders }
    );
  }

  if (url.pathname === "/api/state" && request.method === "PUT") {
    let body;
    try {
      body = await request.json();
    } catch {
      return new Response(JSON.stringify({ ok: false, error: "JSON inválido." }), {
        status: 400,
        headers: apiHeaders
      });
    }
    const validated = validateFullConfigPayload(body);
    if (!validated.ok) {
      return new Response(JSON.stringify({ ok: false, error: validated.error }), {
        status: 400,
        headers: apiHeaders
      });
    }
    await saveConfig(env, validated.config);
    const count = Object.keys(validated.config.destinos).length;
    if (body.notifyChannel !== false && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHANNEL_ID) {
      const summary = typeof body.summary === "string" && body.summary.trim()
        ? `\n${escapeHtml(body.summary.trim())}`
        : "";
      await sendTelegram(
        env,
        env.TELEGRAM_CHANNEL_ID,
        `🖥 <b>Telelink Studio</b> atualizou a central (${count} links ativos).${summary}`
      ).catch(console.error);
    }
    return new Response(
      JSON.stringify({ ok: true, count, config: validated.config }),
      { headers: apiHeaders }
    );
  }

  if (url.pathname === "/api/health" && request.method === "POST") {
    const config = await getConfig(env);
    const results = await checkDestinationsHealth(config);
    return new Response(JSON.stringify({ ok: true, results }), { headers: apiHeaders });
  }

  return new Response(JSON.stringify({ ok: false, error: "not_found" }), {
    status: 404,
    headers: apiHeaders
  });
}

function splitMessage(text, limit = 3600) {
  if (text.length <= limit) return [text];
  const chunks = [];
  let current = "";
  for (const line of text.split("\n")) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length <= limit) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      if (line.length <= limit) {
        current = line;
      } else {
        for (let i = 0; i < line.length; i += limit) {
          chunks.push(line.slice(i, i + limit));
        }
        current = "";
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function stripHtmlTags(html) {
  return decodeHtmlEntities(String(html || "").replace(/<[^>]+>/g, ""));
}

async function sendTelegram(env, chatId, text, replyMarkup = null, parseMode = "HTML") {
  const chunks = splitMessage(String(text || ""), 3600);
  for (let i = 0; i < chunks.length; i++) {
    const payload = {
      chat_id: chatId,
      text: chunks[i],
      disable_web_page_preview: true,
      ...(parseMode ? { parse_mode: parseMode } : {}),
      ...(replyMarkup && i === chunks.length - 1 ? { reply_markup: replyMarkup } : {})
    };
    const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      console.error("telegram_send_failed", response.status, await response.text());
      const fallback = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: stripHtmlTags(chunks[i]),
          disable_web_page_preview: true,
          ...(replyMarkup && i === chunks.length - 1 ? { reply_markup: replyMarkup } : {})
        })
      });
      if (!fallback.ok) {
        throw new Error("telegram_send_failed");
      }
    }
  }
}

async function answerCallback(env, callbackId, text = "") {
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      callback_query_id: callbackId,
      ...(text ? { text } : {})
    })
  });
}

function parseTelegramHealthHtml(html) {
  const body = String(html || "");
  const isTelegramPage =
    /<meta\s+[^>]*property="og:site_name"\s+content="Telegram"/i.test(body) ||
    /\btgme_page_/i.test(body);
  if (!isTelegramPage) {
    return { status: "unknown", title: "Verificação bloqueada/inconclusiva pelo t.me" };
  }
  const hasTitle = /class="[^"]*\btgme_page_title\b/i.test(body);
  const ogMatch = body.match(/<meta\s+[^>]*property="og:title"\s+content="([^"]*)"/i);
  const title = ogMatch ? decodeHtmlEntities(ogMatch[1]).trim() : "";
  if (hasTitle) {
    return { status: "online", title: title || "Ativo" };
  }
  const looksDeletedOrRevoked =
    /^Telegram:\s*Contact\s+@/i.test(title) ||
    /^Join group chat on Telegram$/i.test(title) ||
    /^Telegram:\s*Join Group Chat$/i.test(title);
  if (looksDeletedOrRevoked) {
    return { status: "offline", title };
  }
  return { status: "unknown", title: title || "Verificação inconclusiva" };
}

async function checkSingleTelegramTarget(targetUrl) {
  try {
    const parsed = new URL(targetUrl);
    const probeUrl = `${parsed.origin}${parsed.pathname}`;
    const response = await fetch(probeUrl, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9"
      },
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) {
      return { url: probeUrl, status: "unknown", title: `HTTP ${response.status}` };
    }
    const html = await response.text();
    const parsedHealth = parseTelegramHealthHtml(html);
    console.log(
      JSON.stringify({
        event: "health_probe",
        url: probeUrl,
        httpStatus: response.status,
        bytes: html.length,
        status: parsedHealth.status,
        title: parsedHealth.title
      })
    );
    return { url: probeUrl, ...parsedHealth };
  } catch {
    return { url: targetUrl, status: "unknown", title: "Timeout / sem resposta" };
  }
}

async function checkDestinationsHealth(config) {
  const groupsByProbe = new Map();
  for (const [key, dest] of Object.entries(config.destinos)) {
    if (!validDestination(dest)) continue;
    const parsed = new URL(dest);
    const probeUrl = `${parsed.origin}${parsed.pathname}`;
    if (!groupsByProbe.has(probeUrl)) groupsByProbe.set(probeUrl, []);
    groupsByProbe.get(probeUrl).push(key);
  }
  const results = await Promise.all(
    [...groupsByProbe.entries()].map(async ([probeUrl, keys]) => {
      const check = await checkSingleTelegramTarget(probeUrl);
      return { ...check, count: keys.length, sampleKeys: keys.slice(0, 3) };
    })
  );
  return results.sort((a, b) => b.count - a.count);
}

const MAIN_MENU = {
  keyboard: [
    [{ text: "📊 Resumo" }, { text: "🏆 Hoje" }],
    [{ text: "📈 7 dias" }, { text: "🗓 30 dias" }],
    [{ text: "📂 Pastas" }, { text: "🔗 Links" }],
    [{ text: "🩺 Saúde" }, { text: "⚙️ Ajuda" }]
  ],
  resize_keyboard: true
};

const MENU_ACTIONS = {
  "📊 Resumo": "/resumo",
  "🏆 Hoje": "/ranking todos hoje",
  "📈 7 dias": "/ranking todos 7d",
  "🗓 30 dias": "/ranking todos 30d",
  "📂 Pastas": "/pastas",
  "🔗 Links": "/listar",
  "🩺 Saúde": "/saude",
  "⚙️ Ajuda": "/ajuda",
  // Compatibilidade com teclado antigo:
  "📁 Links Trans": "/pasta Trans",
  "📊 Hoje": "/ranking todos hoje",
  "🔗 Link do Hub": "/link hubTS",
  "🔄 Atualizar menu": "/menu"
};

const HELP_HTML = [
  "<b>⚡ Central de Links — Comandos</b>",
  "",
  "<b>📊 Métricas &amp; Monitoramento</b>",
  "<code>/resumo</code> — painel geral (hoje vs ontem, 7d, 30d)",
  "<code>/ranking todos hoje</code> — ranking geral (hoje, ontem, 7d, 30d)",
  "<code>/ranking Trans 7d</code> — ranking de uma pasta",
  "<code>/trafego nome 7d</code> — acessos de um link específico",
  "<code>/saude</code> — verificar se os bots/canais estão online",
  "<code>/relatorioagora</code> — enviar relatório diário ao canal",
  "",
  "<b>🔗 Gerenciar Links</b>",
  "<code>/pastas</code> — abrir pastas com botões",
  "<code>/pasta Trans</code> — ver links e destinos da pasta",
  "<code>/listar</code> — resumo de todos os links",
  "<code>/ver nome</code> — detalhes completos + cliques do link",
  "<code>/link nome</code> — copiar link fixo e link curto",
  "<code>/criar nome URL</code> — criar link solto",
  "<code>/criarpasta PASTA nome [URL]</code> — criar na pasta (URL opcional se já houver padrão)",
  "<code>/criarlote PASTA URL nome1 nome2</code> — criar vários links de uma vez",
  "",
  "<b>🎯 Trocar Destinos (suporta <code>{nome}</code>)</b>",
  "<code>/destino nome URL</code> — trocar um link",
  "<code>/destinopasta PASTA URL</code> — trocar toda a pasta",
  "<code>/destinotodos URL</code> — trocar TODOS os links de uma vez",
  "Ex.: <code>/destinotodos https://t.me/Islandclub_bot?start={nome}</code>",
  "",
  "<b>🗂 Organização &amp; Sistema</b>",
  "<code>/mover nome PASTA</code> — mover link (ou <code>sempasta</code>)",
  "<code>/renomear antigo novo</code> — renomear link",
  "<code>/remover nome</code> — excluir um link",
  "<code>/exportar</code> — gerar backup JSON",
  "<code>/ativarseguranca</code> — proteger o webhook do bot"
].join("\n");

function periodButtons(target, prefix = "rank") {
  if (`${prefix}:${target}:ontem`.length > 64) return null;
  return {
    inline_keyboard: [
      [
        { text: "📊 Hoje", callback_data: `${prefix}:${target}:hoje` },
        { text: "⏪ Ontem", callback_data: `${prefix}:${target}:ontem` },
        { text: "📈 7d", callback_data: `${prefix}:${target}:7d` },
        { text: "🗓 30d", callback_data: `${prefix}:${target}:30d` }
      ]
    ]
  };
}

function folderButtons(folder) {
  if (`help:destino:${folder}`.length > 64) return null;
  return {
    inline_keyboard: [
      [
        { text: "📊 Hoje", callback_data: `rank:${folder}:hoje` },
        { text: "📈 7d", callback_data: `rank:${folder}:7d` },
        { text: "🗓 30d", callback_data: `rank:${folder}:30d` }
      ],
      [
        { text: "✏️ Trocar destino da pasta", callback_data: `help:destino:${folder}` }
      ]
    ]
  };
}

function foldersListMarkup(config) {
  const rows = [];
  const folders = Object.keys(config.grupos).sort((a, b) => a.localeCompare(b));
  for (let i = 0; i < folders.length; i += 2) {
    const pair = folders.slice(i, i + 2)
      .filter(name => `cmd:pasta:${name}`.length <= 64)
      .map(name => ({
        text: `📁 ${name} (${config.grupos[name].filter(k => hasOwn(config.destinos, k)).length})`,
        callback_data: `cmd:pasta:${name}`
      }));
    if (pair.length) rows.push(pair);
  }
  rows.push([
    { text: "🏆 Ranking Geral (Hoje)", callback_data: "rank:todos:hoje" },
    { text: "📊 Resumo", callback_data: "cmd:resumo" }
  ]);
  return { inline_keyboard: rows };
}

function getAllLooseKeys(config) {
  const grouped = new Set(Object.values(config.grupos).flat());
  return Object.keys(config.destinos)
    .filter(key => !grouped.has(key))
    .sort((a, b) => a.localeCompare(b));
}

async function buildSummaryReply(env, config) {
  const now = Date.now();
  const [todayCounts, yesterdayCounts, weekCounts, monthCounts] = await Promise.all([
    readCounts(env, rangeFor("hoje", now)),
    readCounts(env, rangeFor("ontem", now)),
    readCounts(env, rangeFor("7d", now)),
    readCounts(env, rangeFor("30d", now))
  ]);

  const allKeys = Object.keys(config.destinos);
  const sumFor = (counts, keys) => keys.reduce((acc, k) => acc + (counts[k] || 0), 0);

  const totalToday = sumFor(todayCounts, allKeys);
  const totalYesterday = sumFor(yesterdayCounts, allKeys);
  const total7d = sumFor(weekCounts, allKeys);
  const total30d = sumFor(monthCounts, allKeys);

  const folderLines = Object.entries(config.grupos)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, members]) => {
      const valid = members.filter(k => hasOwn(config.destinos, k));
      return `• <b>${escapeHtml(name)}</b> (${valid.length}): <b>${formatNumber(sumFor(todayCounts, valid))}</b> hoje | ${formatNumber(sumFor(weekCounts, valid))} (7d)`;
    });

  const loose = getAllLooseKeys(config);
  if (loose.length) {
    folderLines.push(
      `• <b>Soltos</b> (${loose.length}): <b>${formatNumber(sumFor(todayCounts, loose))}</b> hoje | ${formatNumber(sumFor(weekCounts, loose))} (7d)`
    );
  }

  const topToday = allKeys
    .map(key => [key, todayCounts[key] || 0])
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5);

  const zeroIn7d = allKeys.filter(key => !(weekCounts[key] || 0));

  const lines = [
    `<b>📊 Resumo Geral — ${formatSaoPauloDate(now)}</b>`,
    "",
    `🔥 <b>Hoje:</b> ${formatNumber(totalToday)} acessos (${formatDelta(totalToday, totalYesterday)} vs ontem)`,
    `⏪ <b>Ontem:</b> ${formatNumber(totalYesterday)} acessos`,
    `📈 <b>7 dias:</b> ${formatNumber(total7d)} acessos`,
    `🗓 <b>30 dias:</b> ${formatNumber(total30d)} acessos`,
    "",
    `<b>📂 Por pasta</b> (${allKeys.length} links ativos):`,
    ...folderLines
  ];

  if (topToday.length) {
    const max = topToday[0][1];
    lines.push("", "<b>🏆 Top 5 de hoje:</b>");
    topToday.forEach(([key, count], idx) => {
      lines.push(`${medalFor(idx)} <b>${escapeHtml(key)}</b> — ${formatNumber(count)} <code>${renderBar(count, max, 6)}</code>`);
    });
  }

  if (zeroIn7d.length) {
    const preview = zeroIn7d.slice(0, 6).map(escapeHtml).join(", ");
    const extra = zeroIn7d.length > 6 ? ` +${zeroIn7d.length - 6}` : "";
    lines.push("", `💤 <b>Sem acessos em 7d (${zeroIn7d.length}):</b> ${preview}${extra}`);
  }

  return {
    text: lines.join("\n"),
    replyMarkup: periodButtons("todos")
  };
}

async function trafficReply(env, config, cmd, parts) {
  if (parts.length < 2 || parts.length > 3) {
    return {
      text: "Use: <code>/trafego nome hoje</code>\nou: <code>/ranking todos 7d</code>"
    };
  }
  const rawTarget = parts[1];
  const range = rangeFor(parts[2] || "hoje");
  if (!range) {
    return { text: "Período inválido. Use <code>hoje</code>, <code>ontem</code>, <code>7d</code> ou <code>30d</code>." };
  }

  let members;
  let title;
  let canonicalTarget = rawTarget;

  if (rawTarget.toLowerCase() === "todos" || rawTarget.toLowerCase() === "all") {
    members = Object.keys(config.destinos);
    title = `Ranking Geral — ${range.label}`;
    canonicalTarget = "todos";
  } else {
    const folder = resolveFolderName(config.grupos, rawTarget);
    if (folder) {
      members = config.grupos[folder].filter(key => hasOwn(config.destinos, key));
      title = `Pasta ${folder} — ${range.label}`;
      canonicalTarget = folder;
    } else if (cmd === "/trafego") {
      const matchedKey = resolveKeyCaseInsensitive(config.destinos, rawTarget);
      if (!matchedKey) return { text: "Link ou pasta não cadastrado. Use /listar ou /pastas." };
      members = [matchedKey];
      title = `${matchedKey} — ${range.label}`;
      canonicalTarget = matchedKey;
    } else {
      return { text: "Pasta não cadastrada. Use /pastas ou <code>/ranking todos hoje</code>." };
    }
  }

  const [counts, yesterdayCounts] = await Promise.all([
    readCounts(env, range),
    range.key === "hoje" ? readCounts(env, rangeFor("ontem")) : Promise.resolve(null)
  ]);

  const rows = members
    .map(key => [key, counts[key] || 0])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const total = rows.reduce((sum, row) => sum + row[1], 0);
  const yesterdayTotal = yesterdayCounts
    ? members.reduce((sum, key) => sum + (yesterdayCounts[key] || 0), 0)
    : null;

  if (rows.length === 1) {
    const deltaText = yesterdayTotal !== null ? ` (${formatDelta(total, yesterdayTotal)} vs ontem)` : "";
    return {
      text: `<b>📊 ${escapeHtml(title)}</b>\n\n<b>${formatNumber(total)}</b> acessos${deltaText}`,
      replyMarkup: periodButtons(canonicalTarget, "traf")
    };
  }

  const max = rows[0]?.[1] || 0;
  const activeRows = rows.filter(([, count]) => count > 0);
  const zeroCount = rows.length - activeRows.length;

  const lines = [`<b>🏆 ${escapeHtml(title)}</b>`, ""];
  if (!activeRows.length) {
    lines.push("Nenhum acesso registrado neste período.");
  } else {
    activeRows.forEach(([key, count], idx) => {
      lines.push(
        `${medalFor(idx)} <b>${escapeHtml(key)}</b>: ${formatNumber(count)} <code>${renderBar(count, max, 6)}</code>`
      );
    });
    if (zeroCount > 0) {
      lines.push(`\n<i>+ ${zeroCount} link(s) com 0 acessos</i>`);
    }
  }

  const deltaText = yesterdayTotal !== null ? ` (${formatDelta(total, yesterdayTotal)} vs ontem)` : "";
  lines.push("", `<b>Total:</b> ${formatNumber(total)} acessos${deltaText}`);

  return {
    text: lines.join("\n"),
    replyMarkup: periodButtons(canonicalTarget)
  };
}

async function dailyReport(env, now = Date.now(), { runHealthCheck = false } = {}) {
  const config = await getConfig(env);
  const localHour = new Date(now - SP_OFFSET_MS).getUTCHours();
  // Se o cron rodar logo após a meia-noite de SP (00h–01h), reporta o dia fechado ("ontem").
  const reportRange = localHour < 2 ? rangeFor("ontem", now) : rangeFor("hoje", now);
  const prevRange = {
    start: reportRange.start - DAY_MS,
    end: reportRange.start
  };

  const [counts, prevCounts] = await Promise.all([
    readCounts(env, reportRange),
    readCounts(env, prevRange)
  ]);

  const allKeys = Object.keys(config.destinos);
  const sumFor = (map, keys) => keys.reduce((sum, k) => sum + (map[k] || 0), 0);

  const total = sumFor(counts, allKeys);
  const prevTotal = sumFor(prevCounts, allKeys);
  const dateLabel = formatSaoPauloDate(reportRange.start + 60_000);

  const folderSummary = Object.entries(config.grupos)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([folder, members]) => {
      const valid = members.filter(k => hasOwn(config.destinos, k));
      return `• <b>${escapeHtml(folder)}:</b> ${formatNumber(sumFor(counts, valid))} acessos`;
    });

  const loose = getAllLooseKeys(config);
  if (loose.length) {
    folderSummary.push(`• <b>Soltos:</b> ${formatNumber(sumFor(counts, loose))} acessos`);
  }

  const topRows = allKeys
    .map(key => [key, counts[key] || 0])
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 10);

  const lines = [`<b>📊 Relatório Diário — ${dateLabel}</b>`, ""];
  if (!total) {
    lines.push("Hoje não houve acessos registrados.");
  } else {
    lines.push(`🔥 <b>Total:</b> ${formatNumber(total)} acessos (${formatDelta(total, prevTotal)} vs dia anterior)`);
    lines.push("", ...folderSummary, "", "<b>🏆 Top perfis:</b>");
    const max = topRows[0][1];
    topRows.forEach(([key, count], idx) => {
      lines.push(`${medalFor(idx)} <b>${escapeHtml(key)}</b>: ${formatNumber(count)} <code>${renderBar(count, max, 6)}</code>`);
    });
  }

  if (env.TELEGRAM_CHANNEL_ID) {
    await sendTelegram(env, env.TELEGRAM_CHANNEL_ID, lines.join("\n"));
  }

  if (runHealthCheck) {
    const health = await checkDestinationsHealth(config);
    const offline = health.filter(item => item.status === "offline");
    if (offline.length) {
      const alertLines = [
        "<b>🚨 ALERTA: Destino possivelmente fora do ar!</b>",
        "",
        ...offline.map(
          item =>
            `❌ <code>${escapeHtml(item.url)}</code> (${item.count} link(s): ${item.sampleKeys.map(escapeHtml).join(", ")})`
        ),
        "",
        "Use <code>/destinotodos https://t.me/NovoBot?start={nome}</code> para trocar rapidamente."
      ];
      const alertText = alertLines.join("\n");
      if (env.TELEGRAM_CHANNEL_ID) await sendTelegram(env, env.TELEGRAM_CHANNEL_ID, alertText);
      if (env.TELEGRAM_ADMIN_ID) await sendTelegram(env, String(env.TELEGRAM_ADMIN_ID).trim(), alertText);
    }
  }
}

async function showMenu(env, chatId) {
  const secured = await isWebhookSecretEnforced(env);
  const statusLine = secured
    ? "🔒 Webhook protegido."
    : "⚠️ Dica: envie <code>/ativarseguranca</code> para blindar o webhook do bot.";
  await sendTelegram(
    env,
    chatId,
    `<b>⚡ Central de Links</b>\n\nEscolha uma opção no menu abaixo.\n${statusLine}`,
    MAIN_MENU
  );
}

function isAuthorizedPrivateMessage(message, adminId) {
  const expected = String(adminId || "").trim();
  if (!expected) return false;
  return (
    message?.chat?.type === "private" &&
    String(message?.from?.id || "") === expected &&
    String(message?.chat?.id || "") === expected
  );
}

async function handleCommand(env, message, origin = "") {
  if (!isAuthorizedPrivateMessage(message, env.TELEGRAM_ADMIN_ID)) return;
  const senderId = String(message.from.id);
  const input = String(message.text || "").trim();
  if (!input) return;

  const mapped = hasOwn(MENU_ACTIONS, input) ? MENU_ACTIONS[input] : input;
  const parts = mapped.split(/\s+/);
  const cmd = parts[0].toLowerCase().split("@")[0];
  const config = await getConfig(env);

  let reply = "";
  let replyMarkup = null;
  let changed = false;
  let channelSummary = "";

  if (["/start", "/menu"].includes(cmd)) {
    await showMenu(env, senderId);
    return;
  } else if (["/ajuda", "/help"].includes(cmd)) {
    reply = HELP_HTML;
    replyMarkup = MAIN_MENU;
  } else if (cmd === "/resumo") {
    const res = await buildSummaryReply(env, config);
    reply = res.text;
    replyMarkup = res.replyMarkup;
  } else if (cmd === "/pastas") {
    const folders = Object.keys(config.grupos).sort((a, b) => a.localeCompare(b));
    if (!folders.length) {
      reply = "Nenhuma pasta cadastrada.";
    } else {
      const rows = folders.map(name => {
        const valid = config.grupos[name].filter(k => hasOwn(config.destinos, k));
        const destSummary = summarizeDestinations(config.destinos, valid)[0]?.[0] || "—";
        return `📁 <b>${escapeHtml(name)}</b> (${valid.length} links)\n   ↳ <code>${escapeHtml(destSummary)}</code>`;
      });
      reply = `<b>📂 Pastas cadastradas</b>\n\n${rows.join("\n\n")}\n\nToque em uma pasta abaixo para abrir:`;
      replyMarkup = foldersListMarkup(config);
    }
  } else if (cmd === "/pasta" && parts.length === 2) {
    const folder = resolveFolderName(config.grupos, parts[1]);
    if (!folder) {
      reply = "Pasta não cadastrada. Use /pastas.";
    } else {
      const members = config.grupos[folder].filter(key => hasOwn(config.destinos, key));
      const destSummary = summarizeDestinations(config.destinos, members)
        .map(([dest, count]) => `• <code>${escapeHtml(dest)}</code> (${count})`)
        .join("\n");
      const list = members
        .map(key => `• <b>${escapeHtml(key)}</b>\n<code>${escapeHtml(publicLink(key))}</code>`)
        .join("\n");
      reply = [
        `<b>📁 Pasta ${escapeHtml(folder)} (${members.length} links)</b>`,
        "",
        `<b>Destino atual:</b>\n${destSummary || "—"}`,
        "",
        list || "Nenhum link nesta pasta."
      ].join("\n");
      replyMarkup = folderButtons(folder);
    }
  } else if (cmd === "/listar") {
    const loose = getAllLooseKeys(config);
    const folders = Object.entries(config.grupos).sort((a, b) => a[0].localeCompare(b[0]));
    const sections = [];
    if (loose.length) {
      const looseLines = loose.map(
        key => `• <b>${escapeHtml(key)}</b> → <code>${escapeHtml(config.destinos[key])}</code>\n  <code>${escapeHtml(publicLink(key))}</code>`
      );
      sections.push(`<b>🔗 Links soltos (${loose.length})</b>\n${looseLines.join("\n")}`);
    }
    if (folders.length) {
      const folderLines = folders.map(([name, members]) => {
        const count = members.filter(k => hasOwn(config.destinos, k)).length;
        return `• 📁 <b>${escapeHtml(name)}</b> (${count} links)`;
      });
      sections.push(`<b>📂 Pastas</b>\n${folderLines.join("\n")}`);
    }
    reply = sections.length
      ? `${sections.join("\n\n")}\n\nToque em uma pasta abaixo ou use <code>/ver NOME</code>:`
      : "Nenhum link cadastrado. Use /criar.";
    replyMarkup = foldersListMarkup(config);
  } else if (["/ver", "/info"].includes(cmd) && parts.length === 2) {
    const matchedKey = resolveKeyCaseInsensitive(config.destinos, parts[1]);
    if (!matchedKey) {
      reply = "Link não encontrado. Use /listar.";
    } else {
      const folder = Object.entries(config.grupos).find(([, list]) => list.includes(matchedKey))?.[0] || "Solto";
      const [cToday, c7d, c30d] = await Promise.all([
        readCounts(env, rangeFor("hoje")),
        readCounts(env, rangeFor("7d")),
        readCounts(env, rangeFor("30d"))
      ]);
      const lines = [
        `<b>🔎 ${escapeHtml(matchedKey)}</b>`,
        "",
        `📂 <b>Pasta:</b> ${escapeHtml(folder)}`,
        `🎯 <b>Destino:</b> <code>${escapeHtml(config.destinos[matchedKey])}</code>`,
        `🔗 <b>Link fixo (GitHub):</b>\n<code>${escapeHtml(publicLink(matchedKey))}</code>`
      ];
      if (origin) {
        lines.push(`⚡ <b>Link direto (sem hop):</b>\n<code>${escapeHtml(shortLink(origin, matchedKey))}</code>`);
      }
      lines.push(
        "",
        `📊 <b>Acessos:</b> ${formatNumber(cToday[matchedKey] || 0)} hoje | ${formatNumber(c7d[matchedKey] || 0)} (7d) | ${formatNumber(c30d[matchedKey] || 0)} (30d)`
      );
      reply = lines.join("\n");
    }
  } else if (cmd === "/link" && parts.length === 2) {
    const matchedKey = resolveKeyCaseInsensitive(config.destinos, parts[1]);
    if (!matchedKey) {
      reply = "Nome não encontrado. Use /listar.";
    } else {
      const lines = [
        `<b>🔗 ${escapeHtml(matchedKey)}</b>`,
        `Fixo: <code>${escapeHtml(publicLink(matchedKey))}</code>`
      ];
      if (origin) {
        lines.push(`Direto: <code>${escapeHtml(shortLink(origin, matchedKey))}</code>`);
      }
      lines.push(`Destino: <code>${escapeHtml(config.destinos[matchedKey])}</code>`);
      reply = lines.join("\n");
    }
  } else if (cmd === "/relatorioagora") {
    await dailyReport(env);
    reply = "✅ Relatório diário enviado ao canal.";
  } else if (["/trafego", "/ranking"].includes(cmd)) {
    const res = await trafficReply(env, config, cmd, parts);
    reply = res.text;
    replyMarkup = res.replyMarkup || null;
  } else if (cmd === "/saude" || cmd === "/checar") {
    const health = await checkDestinationsHealth(config);
    if (!health.length) {
      reply = "Nenhum destino cadastrado para verificar.";
    } else {
      const lines = ["<b>🩺 Saúde dos Destinos (Telegram)</b>", ""];
      for (const item of health) {
        const icon = item.status === "online" ? "✅" : item.status === "offline" ? "❌" : "⚠️";
        const detail = item.title ? ` — ${escapeHtml(item.title)}` : "";
        lines.push(`${icon} <code>${escapeHtml(item.url)}</code>${detail}\n   ↳ ${item.count} link(s)`);
      }
      const offlineCount = health.filter(i => i.status === "offline").length;
      const unknownCount = health.filter(i => i.status === "unknown").length;
      lines.push(
        "",
        offlineCount
          ? `🚨 <b>${offlineCount} destino(s) parecem offline ou revogados!</b>`
          : unknownCount
            ? `⚠️ <b>${unknownCount} destino(s) não puderam ser validados automaticamente</b> (o t.me pode limitar checagens vindas de servidores).`
            : "✅ Todos os destinos confirmados online."
      );
      reply = lines.join("\n");
    }
  } else if (cmd === "/exportar" || cmd === "/backup") {
    const payload = JSON.stringify(
      {
        destinos: config.destinos,
        grupos: config.grupos,
        enviarOrigemAoBot: false
      },
      null,
      2
    );
    reply = `<b>💾 Backup atual (${Object.keys(config.destinos).length} links)</b>\n\n<pre>${escapeHtml(payload)}</pre>`;
  } else if (cmd === "/ativarseguranca") {
    if (!origin) {
      reply = "❌ Não foi possível detectar o domínio do Worker.";
    } else {
      const secret = await deriveWebhookSecret(env);
      const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: `${origin}/webhook`,
          allowed_updates: ["message", "callback_query"],
          drop_pending_updates: false,
          secret_token: secret
        })
      });
      const data = await response.json().catch(() => ({ ok: false }));
      if (!response.ok || !data.ok) {
        reply = "❌ Falha ao atualizar o webhook no Telegram. Tente novamente.";
      } else {
        await env.DESTINOS_KV.put("webhook_secret_enabled", "1");
        reply = "🔒 <b>Segurança ativada!</b>\nO webhook agora exige <code>secret_token</code> criptográfico do Telegram em todas as requisições.";
      }
    }
  } else if (cmd === "/destinotodos") {
    if (parts.length !== 2) {
      reply = "Use: <code>/destinotodos https://t.me/Islandclub_bot?start={nome}</code>";
    } else {
      const template = parts[1];
      const keys = Object.keys(config.destinos);
      if (!keys.length) {
        reply = "Nenhum link cadastrado.";
      } else {
        const nextDestinos = { ...config.destinos };
        let invalidKey = null;
        for (const key of keys) {
          const resolved = expandDestination(template, key);
          if (!validDestination(resolved)) {
            invalidKey = key;
            break;
          }
          nextDestinos[key] = resolved;
        }
        if (invalidKey) {
          reply = `❌ Destino inválido para <b>${escapeHtml(invalidKey)}</b>. Use um link <code>https://t.me/...</code> válido.`;
        } else {
          config.destinos = nextDestinos;
          config.meta ||= { globalTemplate: null, folderTemplates: {} };
          config.meta.globalTemplate = template;
          for (const folder of Object.keys(config.grupos)) {
            config.meta.folderTemplates[folder] = template;
          }
          changed = true;
          const examples = keys
            .slice(0, 3)
            .map(k => `• ${escapeHtml(k)} → <code>${escapeHtml(config.destinos[k])}</code>`)
            .join("\n");
          reply = `✅ <b>Todos os ${keys.length} links atualizados!</b>\n\nExemplos:\n${examples}\n\n⚡ A alteração já está valendo.`;
          channelSummary = `Todos os ${keys.length} links atualizados para <code>${escapeHtml(template)}</code>.`;
        }
      }
    }
  } else if (cmd === "/destinopasta") {
    if (parts.length !== 3) {
      reply = "Use: <code>/destinopasta Trans https://t.me/Islandclub_bot?start={nome}</code>";
    } else {
      const folder = resolveFolderName(config.grupos, parts[1]);
      const template = parts[2];
      if (!folder) {
        reply = "Pasta não cadastrada. Use /pastas.";
      } else {
        const members = config.grupos[folder].filter(key => hasOwn(config.destinos, key));
        if (!members.length) {
          reply = "Essa pasta não possui links válidos.";
        } else {
          const updates = {};
          let invalidKey = null;
          for (const key of members) {
            const resolved = expandDestination(template, key);
            if (!validDestination(resolved)) {
              invalidKey = key;
              break;
            }
            updates[key] = resolved;
          }
          if (invalidKey) {
            reply = `❌ Destino inválido para <b>${escapeHtml(invalidKey)}</b>. Use um link <code>https://t.me/...</code> válido.`;
          } else {
            Object.assign(config.destinos, updates);
            config.meta ||= { globalTemplate: null, folderTemplates: {} };
            config.meta.folderTemplates[folder] = template;
            changed = true;
            const sample = members
              .slice(0, 2)
              .map(k => `• ${escapeHtml(k)} → <code>${escapeHtml(config.destinos[k])}</code>`)
              .join("\n");
            reply = `✅ <b>Pasta ${escapeHtml(folder)} atualizada (${members.length} links)!</b>\n\n${sample}\n\n⚡ A alteração já está valendo.`;
            channelSummary = `Pasta ${escapeHtml(folder)} (${members.length} links) → <code>${escapeHtml(template)}</code>.`;
          }
        }
      }
    }
  } else if (cmd === "/criarpasta") {
    if (parts.length !== 3 && parts.length !== 4) {
      reply = "Use: <code>/criarpasta Trans nome https://t.me/Islandclub_bot?start={nome}</code>\nOu apenas <code>/criarpasta Trans nome</code> para usar o destino padrão da pasta.";
    } else {
      const rawFolder = parts[1];
      const key = parts[2];
      const folder = resolveFolderName(config.grupos, rawFolder) || rawFolder;
      const template = parts[3] || inferFolderTemplate(config, folder);
      if (!isValidLinkName(folder) || !isValidLinkName(key)) {
        reply = "Nome inválido ou reservado. Use até 64 letras sem acento, números, - ou _.";
      } else if (!template) {
        reply = "Informe a URL de destino, ex.:\n<code>/criarpasta Trans nome https://t.me/Islandclub_bot?start={nome}</code>";
      } else {
        const destination = expandDestination(template, key);
        if (!validDestination(destination)) {
          reply = "Destino inválido. Use um link <code>https://t.me/...</code> válido.";
        } else if (resolveKeyCaseInsensitive(config.destinos, key)) {
          reply = "Esse nome já existe. Para alterar, use /destino.";
        } else {
          config.destinos[key] = destination;
          (config.grupos[folder] ||= []).push(key);
          changed = true;
          reply = [
            `✅ <b>Link criado na pasta ${escapeHtml(folder)}!</b>`,
            `Fixo: <code>${escapeHtml(publicLink(key))}</code>`,
            ...(origin ? [`Direto: <code>${escapeHtml(shortLink(origin, key))}</code>`] : []),
            `Destino: <code>${escapeHtml(destination)}</code>`
          ].join("\n");
          channelSummary = `Novo link <b>${escapeHtml(key)}</b> na pasta ${escapeHtml(folder)}.`;
        }
      }
    }
  } else if (cmd === "/criarlote") {
    if (parts.length < 4) {
      reply = "Use: <code>/criarlote Trans https://t.me/Islandclub_bot?start={nome} conta1 conta2 conta3</code>";
    } else {
      const rawFolder = parts[1];
      const template = parts[2];
      const names = parts.slice(3);
      const folder = resolveFolderName(config.grupos, rawFolder) || rawFolder;
      if (!isValidLinkName(folder)) {
        reply = "Nome de pasta inválido ou reservado.";
      } else {
        const created = [];
        const skipped = [];
        for (const key of names) {
          if (!isValidLinkName(key)) {
            skipped.push(`${key} (nome inválido)`);
            continue;
          }
          if (resolveKeyCaseInsensitive(config.destinos, key)) {
            skipped.push(`${key} (já existe)`);
            continue;
          }
          const resolved = expandDestination(template, key);
          if (!validDestination(resolved)) {
            skipped.push(`${key} (destino inválido)`);
            continue;
          }
          config.destinos[key] = resolved;
          (config.grupos[folder] ||= []).push(key);
          created.push(key);
        }
        if (created.length) {
          changed = true;
          config.meta ||= { globalTemplate: null, folderTemplates: {} };
          config.meta.folderTemplates[folder] = template;
        }
        const lines = [];
        if (created.length) {
          lines.push(`✅ <b>${created.length} link(s) criados na pasta ${escapeHtml(folder)}:</b>`);
          created.forEach(k => lines.push(`• <b>${escapeHtml(k)}</b>\n<code>${escapeHtml(publicLink(k))}</code>`));
        }
        if (skipped.length) {
          lines.push("", `⚠️ <b>Ignorados (${skipped.length}):</b> ${skipped.map(escapeHtml).join(", ")}`);
        }
        reply = lines.join("\n") || "Nenhum link criado.";
        if (created.length) {
          channelSummary = `${created.length} link(s) criados em lote na pasta ${escapeHtml(folder)}.`;
        }
      }
    }
  } else if (["/criar", "/destino"].includes(cmd) && parts.length === 3) {
    const rawKey = parts[1];
    const template = parts[2];
    if (!isValidLinkName(rawKey)) {
      reply = "Nome inválido ou reservado. Use até 64 letras sem acento, números, - ou _.";
    } else {
      const existingKey = resolveKeyCaseInsensitive(config.destinos, rawKey);
      const key = cmd === "/destino" && existingKey ? existingKey : rawKey;
      const destination = expandDestination(template, key);
      if (!validDestination(destination)) {
        reply = "Destino inválido. Use um link <code>https://t.me/...</code> válido.";
      } else if (cmd === "/criar" && existingKey) {
        reply = "Esse nome já existe. Para alterar, use /destino.";
      } else if (cmd === "/destino" && !existingKey) {
        reply = "Esse nome não existe. Para cadastrar, use /criar.";
      } else {
        config.destinos[key] = destination;
        changed = true;
        reply = [
          `✅ <b>Salvo para ${escapeHtml(key)}!</b>`,
          `Fixo: <code>${escapeHtml(publicLink(key))}</code>`,
          `Destino: <code>${escapeHtml(destination)}</code>`,
          "⚡ A alteração já está valendo."
        ].join("\n");
        channelSummary = `Link <b>${escapeHtml(key)}</b> → <code>${escapeHtml(destination)}</code>.`;
      }
    }
  } else if (cmd === "/remover" && parts.length === 2) {
    const matchedKey = resolveKeyCaseInsensitive(config.destinos, parts[1]);
    if (!matchedKey) {
      reply = "Link não encontrado. Use /listar.";
    } else {
      delete config.destinos[matchedKey];
      for (const folder of Object.keys(config.grupos)) {
        config.grupos[folder] = config.grupos[folder].filter(k => k !== matchedKey);
      }
      changed = true;
      reply = `🗑 Link <b>${escapeHtml(matchedKey)}</b> removido com sucesso.`;
      channelSummary = `Link <b>${escapeHtml(matchedKey)}</b> removido.`;
    }
  } else if (cmd === "/mover" && parts.length === 3) {
    const matchedKey = resolveKeyCaseInsensitive(config.destinos, parts[1]);
    const rawFolder = parts[2];
    if (!matchedKey) {
      reply = "Link não encontrado. Use /listar.";
    } else if (rawFolder.toLowerCase() === "sempasta") {
      for (const folder of Object.keys(config.grupos)) {
        config.grupos[folder] = config.grupos[folder].filter(k => k !== matchedKey);
      }
      changed = true;
      reply = `✅ Link <b>${escapeHtml(matchedKey)}</b> movido para <b>Links soltos</b>.`;
      channelSummary = `Link <b>${escapeHtml(matchedKey)}</b> movido para soltos.`;
    } else if (!isValidLinkName(rawFolder)) {
      reply = "Nome de pasta inválido ou reservado.";
    } else {
      const targetFolder = resolveFolderName(config.grupos, rawFolder) || rawFolder;
      for (const folder of Object.keys(config.grupos)) {
        config.grupos[folder] = config.grupos[folder].filter(k => k !== matchedKey);
      }
      (config.grupos[targetFolder] ||= []).push(matchedKey);
      changed = true;
      reply = `✅ Link <b>${escapeHtml(matchedKey)}</b> movido para a pasta <b>${escapeHtml(targetFolder)}</b>.`;
      channelSummary = `Link <b>${escapeHtml(matchedKey)}</b> movido para pasta ${escapeHtml(targetFolder)}.`;
    }
  } else if (cmd === "/renomear" && parts.length === 3) {
    const oldKey = resolveKeyCaseInsensitive(config.destinos, parts[1]);
    const newKey = parts[2];
    if (!oldKey) {
      reply = "Link original não encontrado. Use /listar.";
    } else if (!isValidLinkName(newKey)) {
      reply = "Novo nome inválido ou reservado. Use até 64 letras sem acento, números, - ou _.";
    } else if (oldKey !== newKey && resolveKeyCaseInsensitive(config.destinos, newKey)) {
      reply = "Já existe um link com o novo nome.";
    } else {
      let dest = config.destinos[oldKey];
      try {
        const parsed = new URL(dest);
        if (parsed.searchParams.get("start") === oldKey) {
          parsed.searchParams.set("start", newKey);
          dest = parsed.toString();
        }
      } catch {
        // keep as is
      }
      delete config.destinos[oldKey];
      config.destinos[newKey] = dest;
      for (const folder of Object.keys(config.grupos)) {
        config.grupos[folder] = config.grupos[folder].map(k => (k === oldKey ? newKey : k));
      }
      changed = true;
      reply = [
        `✅ Renomeado: <b>${escapeHtml(oldKey)}</b> → <b>${escapeHtml(newKey)}</b>`,
        `Fixo: <code>${escapeHtml(publicLink(newKey))}</code>`,
        `Destino: <code>${escapeHtml(dest)}</code>`
      ].join("\n");
      channelSummary = `Link renomeado: <b>${escapeHtml(oldKey)}</b> → <b>${escapeHtml(newKey)}</b>.`;
    }
  } else {
    reply = `Comando não reconhecido.\n\n${HELP_HTML}`;
  }

  if (changed) await saveConfig(env, config);
  await sendTelegram(env, senderId, reply, replyMarkup);
  if (changed && env.TELEGRAM_CHANNEL_ID) {
    await sendTelegram(
      env,
      env.TELEGRAM_CHANNEL_ID,
      `🔄 <b>Central de links atualizada</b>\n${channelSummary || reply}`
    );
  }
}

async function handleCallback(env, query, origin = "") {
  const adminId = String(env.TELEGRAM_ADMIN_ID || "").trim();
  const senderId = String(query?.from?.id || "");
  const chatType = query?.message?.chat?.type;
  if (!adminId || senderId !== adminId || (chatType && chatType !== "private")) {
    await answerCallback(env, query.id);
    return;
  }
  await answerCallback(env, query.id);
  const data = String(query.data || "");
  const fakeMessage = text => ({
    from: query.from,
    chat: { id: query.from.id, type: "private" },
    text
  });
  if (data === "cmd:pastas") return handleCommand(env, fakeMessage("/pastas"), origin);
  if (data === "cmd:resumo") return handleCommand(env, fakeMessage("/resumo"), origin);
  if (data.startsWith("cmd:pasta:")) return handleCommand(env, fakeMessage(`/pasta ${data.slice(10)}`), origin);
  if (data.startsWith("cmd:link:")) return handleCommand(env, fakeMessage(`/link ${data.slice(9)}`), origin);
  if (data.startsWith("rank:")) {
    const [, folder, period] = data.split(":");
    return handleCommand(env, fakeMessage(`/ranking ${folder} ${period}`), origin);
  }
  if (data.startsWith("traf:")) {
    const [, target, period] = data.split(":");
    return handleCommand(env, fakeMessage(`/trafego ${target} ${period}`), origin);
  }
  if (data.startsWith("help:destino:")) {
    const folder = data.slice(13);
    return sendTelegram(
      env,
      senderId,
      `Para trocar todos os links da pasta <b>${escapeHtml(folder)}</b>, envie:\n\n<code>/destinopasta ${escapeHtml(folder)} https://t.me/Islandclub_bot?start={nome}</code>\n\nO trecho <code>{nome}</code> vira automaticamente o nome de cada perfil.`,
      MAIN_MENU
    );
  }
  if (data === "help:criar") {
    return sendTelegram(
      env,
      senderId,
      "Para criar um link na pasta Trans, envie:\n\n<code>/criarpasta Trans nome</code>\nou\n<code>/criarpasta Trans nome https://t.me/Islandclub_bot?start={nome}</code>",
      MAIN_MENU
    );
  }
  return showMenu(env, senderId);
}

async function handleRedirect(request, env, ctx, rawKey, source) {
  if (!NAME_RE.test(rawKey)) {
    return new Response("Link inválido", {
      status: 400,
      headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" }
    });
  }
  const destinos = await getDestinos(env);
  const canonicalKey = resolveKeyCaseInsensitive(destinos, rawKey);
  const destination = canonicalKey ? destinos[canonicalKey] : null;
  if (!validDestination(destination)) {
    return new Response("Link não encontrado", {
      status: 404,
      headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" }
    });
  }
  if (env.DB && !isAutomatedRequest(request)) {
    const cleanSource = NAME_RE.test(source) ? source : null;
    ctx.waitUntil(
      env.DB.prepare("INSERT INTO click_events (bot, src, occurred_at) VALUES (?1, ?2, ?3)")
        .bind(canonicalKey, cleanSource, Date.now())
        .run()
        .catch(console.error)
    );
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: destination,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow"
    }
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const jsonHeaders = {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow"
    };

    if (url.pathname.startsWith("/api/")) {
      return handleAdminApi(request, env, url);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "https://tstwitter.github.io",
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Access-Control-Max-Age": "86400"
        }
      });
    }

    if (url.pathname === "/robots.txt") {
      return new Response("User-agent: *\nDisallow: /\n", {
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400" }
      });
    }

    if (url.pathname === "/" || url.pathname === "/health") {
      return new Response(JSON.stringify({ ok: true, service: "telelink", version: 2 }), {
        headers: jsonHeaders
      });
    }

    // Redirecionamento via /go?bot=nome ou /go/nome
    if (url.pathname === "/go" || url.pathname.startsWith("/go/")) {
      const pathKey = url.pathname.startsWith("/go/") ? safeDecodeURIComponent(url.pathname.slice(4)) : "";
      const key = pathKey || url.searchParams.get("bot") || "";
      const source = url.searchParams.get("src") || "";
      return handleRedirect(request, env, ctx, key, source);
    }

    // Endpoint /config protegido (não expõe links privados publicamente)
    if (url.pathname === "/config") {
      const requiredToken = String(env.STATS_TOKEN || env.WEBHOOK_SECRET || "").trim();
      const auth = request.headers.get("authorization") || "";
      const provided = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      if (!requiredToken || !timingSafeEqual(provided, requiredToken)) {
        return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
          status: 401,
          headers: jsonHeaders
        });
      }
      const config = await getConfig(env);
      return new Response(
        JSON.stringify({ destinos: config.destinos, grupos: config.grupos, enviarOrigemAoBot: false }),
        { headers: jsonHeaders }
      );
    }

    // Registro autenticado de webhook (use /ativarseguranca no Telegram ou WEBHOOK_SECRET)
    if (url.pathname === "/setup-webhook") {
      const configuredSecret = String(env.WEBHOOK_SECRET || "").trim();
      const auth = request.headers.get("authorization") || "";
      const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      const querySecret = url.searchParams.get("secret") || "";
      const provided = bearer || querySecret;
      if (!configuredSecret || !timingSafeEqual(provided, configuredSecret)) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: "Protegido. Envie /ativarseguranca no privado do bot ou configure WEBHOOK_SECRET."
          }),
          { status: 403, headers: jsonHeaders }
        );
      }
      const secretToken = await deriveWebhookSecret(env);
      const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: `${url.origin}/webhook`,
          allowed_updates: ["message", "callback_query"],
          drop_pending_updates: false,
          secret_token: secretToken
        })
      });
      if (response.ok && env.DESTINOS_KV) {
        await env.DESTINOS_KV.put("webhook_secret_enabled", "1");
      }
      return new Response(await response.text(), { status: response.status, headers: jsonHeaders });
    }

    // Webhook do Telegram com validação de secret_token
    if (url.pathname === "/webhook" && request.method === "POST") {
      if (await isWebhookSecretEnforced(env)) {
        const expected = await deriveWebhookSecret(env);
        const received = request.headers.get("x-telegram-bot-api-secret-token") || "";
        if (!timingSafeEqual(received, expected)) {
          return new Response("Forbidden", { status: 403 });
        }
      }
      let update;
      try {
        update = await request.json();
      } catch {
        return new Response("Bad Request", { status: 400 });
      }
      if (update.callback_query) {
        ctx.waitUntil(handleCallback(env, update.callback_query, url.origin).catch(console.error));
      } else if (update.message?.text) {
        ctx.waitUntil(handleCommand(env, update.message, url.origin).catch(console.error));
      }
      return new Response("OK");
    }

    // Link curto direto: https://telelink-bot.ghostlab.cfd/<nome>
    const slug = url.pathname.slice(1);
    if (slug && !slug.includes("/") && !RESERVED_PATHS.has(slug.toLowerCase()) && NAME_RE.test(slug)) {
      const source = url.searchParams.get("src") || "";
      return handleRedirect(request, env, ctx, slug, source);
    }

    return new Response("Not Found", {
      status: 404,
      headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" }
    });
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(dailyReport(env, Date.now(), { runHealthCheck: true }));
  }
};

export {
  DEFAULT_DESTINOS,
  DEFAULT_GRUPOS,
  isValidLinkName,
  expandDestination,
  validDestination,
  resolveKeyCaseInsensitive,
  isAutomatedRequest,
  parseTelegramHealthHtml,
  rangeFor,
  formatDelta,
  splitMessage,
  timingSafeEqual,
  validateFullConfigPayload,
  getConfig,
  saveConfig,
  handleCommand,
  handleCallback,
  dailyReport
};
