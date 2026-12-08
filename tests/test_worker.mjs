import assert from "node:assert/strict";
import test from "node:test";
import worker, {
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
  getConfig,
  handleCommand,
  dailyReport
} from "../cloudflare-bot-worker.js";

function createMockKV(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    async get(key, opts) {
      if (!store.has(key)) return null;
      const raw = store.get(key);
      return opts?.type === "json" ? JSON.parse(raw) : raw;
    },
    async put(key, value) {
      store.set(key, String(value));
    }
  };
}

function createMockDB(clickRows = []) {
  const inserted = [];
  return {
    inserted,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run() {
              if (sql.includes("INSERT INTO click_events")) {
                inserted.push({ bot: args[0], src: args[1], occurred_at: args[2] });
              }
              return { success: true };
            },
            async all() {
              const [start, end] = args;
              const counts = new Map();
              for (const row of clickRows) {
                if (row.occurred_at >= start && row.occurred_at < end) {
                  counts.set(row.bot, (counts.get(row.bot) || 0) + 1);
                }
              }
              return {
                results: [...counts.entries()].map(([bot, clicks]) => ({ bot, clicks }))
              };
            }
          };
        }
      };
    }
  };
}

function mockCtx() {
  const pending = [];
  return {
    pending,
    waitUntil(promise) {
      pending.push(promise);
    },
    async flush() {
      await Promise.all(pending);
    }
  };
}

test("DEFAULT_DESTINOS contém os 36 links apontando para Islandclub_bot com start=<nome> e sem '-'", () => {
  const keys = Object.keys(DEFAULT_DESTINOS);
  assert.equal(keys.length, 36);
  assert.equal(Object.prototype.hasOwnProperty.call(DEFAULT_DESTINOS, "-"), false);
  for (const key of keys) {
    assert.equal(DEFAULT_DESTINOS[key], `https://t.me/Islandclub_bot?start=${key}`);
  }
  assert.equal(DEFAULT_GRUPOS.Trans.length, 20);
  assert.equal(DEFAULT_GRUPOS.vazados.length, 5);
  assert.equal(DEFAULT_GRUPOS.Cuck.length, 5);
  assert.equal(DEFAULT_GRUPOS.vazados.includes("-"), false);
});

test("expandDestination e validDestination validam e expandem {nome} e {bot}", () => {
  assert.equal(
    expandDestination("https://t.me/Islandclub_bot?start={nome}", "Centraldoll_"),
    "https://t.me/Islandclub_bot?start=Centraldoll_"
  );
  assert.equal(
    expandDestination("https://t.me/Islandclub_bot?start={BOT}", "hubTS"),
    "https://t.me/Islandclub_bot?start=hubTS"
  );
  assert.equal(validDestination("https://t.me/Islandclub_bot?start=sinfuldolls"), true);
  assert.equal(validDestination("https://t.me/+H-YYmpwMutJmMDMx"), true);
  for (const bad of [
    "http://t.me/Islandclub_bot",
    "https://t.me.evil.com/bot",
    "https://user:pass@t.me/bot",
    "https://t.me:443/bot",
    "https://t.me:8443/bot",
    "https://t.me/",
    "https://t.me/bot\\x",
    "https://t.me/bot\nfoo",
    "javascript:alert(1)"
  ]) {
    assert.equal(validDestination(bad), false, `Esperava rejeitar: ${bad}`);
  }
});

test("isValidLinkName bloqueia nomes reservados e propriedades de prototype", () => {
  assert.equal(isValidLinkName("sinfuldolls"), true);
  assert.equal(isValidLinkName("Centraldoll_"), true);
  for (const reserved of ["__proto__", "constructor", "prototype", "go", "webhook", "config", "todos", "sempasta"]) {
    assert.equal(isValidLinkName(reserved), false, `Deveria bloquear ${reserved}`);
  }
});

test("isAutomatedRequest filtra crawlers mas aceita navegadores reais do X/Twitter", () => {
  const realIosX = new Request("https://telelink-bot.ghostlab.cfd/go?bot=sinfuldolls", {
    headers: {
      "user-agent":
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Twitter for iPhone"
    }
  });
  const realAndroidX = new Request("https://telelink-bot.ghostlab.cfd/go?bot=sinfuldolls", {
    headers: {
      "user-agent":
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/128.0.0.0 Mobile Safari/537.36 TwitterAndroid"
    }
  });
  const twitterCrawler = new Request("https://telelink-bot.ghostlab.cfd/go?bot=sinfuldolls", {
    headers: { "user-agent": "Twitterbot/1.0" }
  });
  const telegramPreview = new Request("https://telelink-bot.ghostlab.cfd/go?bot=sinfuldolls", {
    headers: { "user-agent": "TelegramBot (like TwitterBot)" }
  });
  const headReq = new Request("https://telelink-bot.ghostlab.cfd/go?bot=sinfuldolls", {
    method: "HEAD",
    headers: { "user-agent": "Mozilla/5.0" }
  });
  const prefetchReq = new Request("https://telelink-bot.ghostlab.cfd/go?bot=sinfuldolls", {
    headers: { "user-agent": "Mozilla/5.0", "sec-purpose": "prefetch" }
  });

  assert.equal(isAutomatedRequest(realIosX), false);
  assert.equal(isAutomatedRequest(realAndroidX), false);
  assert.equal(isAutomatedRequest(twitterCrawler), true);
  assert.equal(isAutomatedRequest(telegramPreview), true);
  assert.equal(isAutomatedRequest(headReq), true);
  assert.equal(isAutomatedRequest(prefetchReq), true);
});

test("parseTelegramHealthHtml diferencia destinos ativos, offline e respostas bloqueadas/vazias", () => {
  const activeBot = `
    <meta property="og:site_name" content="Telegram">
    <meta property="og:title" content="Island Club🏝">
    <div class="tgme_page_title"><span dir="auto">Island Club🏝</span></div>
  `;
  const missingBot = `
    <meta property="og:site_name" content="Telegram">
    <meta property="og:title" content="Telegram: Contact @deleted_bot">
    <a class="tgme_action_button_new" href="tg://resolve?domain=deleted_bot">Send Message</a>
  `;
  const revokedInvite = `
    <meta property="og:site_name" content="Telegram">
    <meta property="og:title" content="Join group chat on Telegram">
    <a class="tgme_action_button" href="tg://join?invite=xxx">Join Group</a>
  `;
  assert.deepEqual(parseTelegramHealthHtml(activeBot), { status: "online", title: "Island Club🏝" });
  assert.equal(parseTelegramHealthHtml(missingBot).status, "offline");
  assert.equal(parseTelegramHealthHtml(revokedInvite).status, "offline");
  // Resposta vazia ou bloqueada pelo edge do t.me nunca deve gerar falso positivo offline:
  assert.equal(parseTelegramHealthHtml("").status, "unknown");
  assert.equal(parseTelegramHealthHtml("<html><body>Access denied</body></html>").status, "unknown");
});

test("fetch /go e link direto /<nome> fazem 302 case-insensitive e ignoram crawler nas métricas", async () => {
  const db = createMockDB();
  const env = { DESTINOS_KV: createMockKV(), DB: db };
  const ctx = mockCtx();

  const res = await worker.fetch(
    new Request("https://telelink-bot.ghostlab.cfd/go?bot=radartrans&src=bio01", {
      headers: { "user-agent": "Mozilla/5.0 (iPhone) Twitter for iPhone" }
    }),
    env,
    ctx
  );
  await ctx.flush();
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "https://t.me/Islandclub_bot?start=Radartrans");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  assert.equal(db.inserted.length, 1);
  assert.equal(db.inserted[0].bot, "Radartrans");
  assert.equal(db.inserted[0].src, "bio01");

  const directRes = await worker.fetch(
    new Request("https://telelink-bot.ghostlab.cfd/sinfuldolls", {
      headers: { "user-agent": "Twitterbot/1.0" }
    }),
    env,
    ctx
  );
  await ctx.flush();
  assert.equal(directRes.status, 302);
  assert.equal(directRes.headers.get("location"), "https://t.me/Islandclub_bot?start=sinfuldolls");
  // Crawler redireciona normalmente mas NÃO infla a contagem em D1:
  assert.equal(db.inserted.length, 1);
});

test("segurança: /config não expõe destinos sem token, /setup-webhook bloqueado e /webhook exige secret_token quando ativo", async () => {
  const kv = createMockKV({ webhook_secret_enabled: "1" });
  const env = {
    DESTINOS_KV: kv,
    TELEGRAM_BOT_TOKEN: "12345:TEST_TOKEN",
    TELEGRAM_ADMIN_ID: "999",
    WEBHOOK_SECRET: "meu-segredo-webhook"
  };
  const ctx = mockCtx();

  const rootRes = await worker.fetch(new Request("https://telelink-bot.ghostlab.cfd/"), env, ctx);
  assert.equal(rootRes.status, 200);
  const rootBody = await rootRes.json();
  assert.equal(rootBody.destinos, undefined);

  const cfgNoAuth = await worker.fetch(new Request("https://telelink-bot.ghostlab.cfd/config"), env, ctx);
  assert.equal(cfgNoAuth.status, 401);

  const cfgAuth = await worker.fetch(
    new Request("https://telelink-bot.ghostlab.cfd/config", {
      headers: { authorization: "Bearer meu-segredo-webhook" }
    }),
    env,
    ctx
  );
  assert.equal(cfgAuth.status, 200);

  const setupNoAuth = await worker.fetch(new Request("https://telelink-bot.ghostlab.cfd/setup-webhook"), env, ctx);
  assert.equal(setupNoAuth.status, 403);

  const forgedWebhook = await worker.fetch(
    new Request("https://telelink-bot.ghostlab.cfd/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message: { from: { id: 999 }, chat: { id: 999, type: "private" }, text: "/destinotodos https://t.me/EvilBot" }
      })
    }),
    env,
    ctx
  );
  assert.equal(forgedWebhook.status, 403);
});

test("comandos /destinotodos, /remover (sem ressurreição zumbi), /criarpasta sem URL, /mover e /renomear", async () => {
  const sent = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
  };

  try {
    const kv = createMockKV({
      config_destinos: JSON.stringify({
        sinfuldolls: "https://t.me/+Antigo",
        "-": "https://t.me/+Antigo",
        boletimvelvet: "https://t.me/+Antigo"
      }),
      config_grupos: JSON.stringify({
        Trans: ["sinfuldolls"],
        vazados: ["-", "boletimvelvet"]
      })
    });
    const env = {
      DESTINOS_KV: kv,
      DB: createMockDB(),
      TELEGRAM_BOT_TOKEN: "tok",
      TELEGRAM_ADMIN_ID: "42",
      TELEGRAM_CHANNEL_ID: "-1001"
    };
    const msg = text => ({ from: { id: 42 }, chat: { id: 42, type: "private" }, text });

    // 1. /destinotodos com {nome}
    await handleCommand(env, msg("/destinotodos https://t.me/Islandclub_bot?start={nome}"), "https://telelink-bot.ghostlab.cfd");
    let cfg = await getConfig(env);
    assert.equal(cfg.destinos.sinfuldolls, "https://t.me/Islandclub_bot?start=sinfuldolls");
    assert.equal(cfg.destinos.boletimvelvet, "https://t.me/Islandclub_bot?start=boletimvelvet");

    // 2. /remover - (não deve ressuscitar depois!)
    await handleCommand(env, msg("/remover -"), "https://telelink-bot.ghostlab.cfd");
    cfg = await getConfig(env);
    assert.equal(Object.prototype.hasOwnProperty.call(cfg.destinos, "-"), false);
    assert.equal(cfg.grupos.vazados.includes("-"), false);

    // 3. /criarpasta sem URL herda automaticamente o template {nome} da pasta!
    await handleCommand(env, msg("/criarpasta Trans novadoll"), "https://telelink-bot.ghostlab.cfd");
    cfg = await getConfig(env);
    assert.equal(cfg.destinos.novadoll, "https://t.me/Islandclub_bot?start=novadoll");
    assert.equal(cfg.grupos.Trans.includes("novadoll"), true);

    // 4. /mover novadoll vazados
    await handleCommand(env, msg("/mover novadoll vazados"), "https://telelink-bot.ghostlab.cfd");
    cfg = await getConfig(env);
    assert.equal(cfg.grupos.Trans.includes("novadoll"), false);
    assert.equal(cfg.grupos.vazados.includes("novadoll"), true);

    // 5. /renomear novadoll novadoll2 atualiza também ?start=novadoll -> ?start=novadoll2
    await handleCommand(env, msg("/renomear novadoll novadoll2"), "https://telelink-bot.ghostlab.cfd");
    cfg = await getConfig(env);
    assert.equal(cfg.destinos.novadoll, undefined);
    assert.equal(cfg.destinos.novadoll2, "https://t.me/Islandclub_bot?start=novadoll2");
    assert.equal(cfg.grupos.vazados.includes("novadoll2"), true);

    // 6. Mensagem fora de chat privado é ignorada
    const beforeCount = sent.length;
    await handleCommand(env, { from: { id: 42 }, chat: { id: -999, type: "group" }, text: "/remover novadoll2" });
    assert.equal(sent.length, beforeCount);
    cfg = await getConfig(env);
    assert.equal(cfg.destinos.novadoll2, "https://t.me/Islandclub_bot?start=novadoll2");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("dailyReport inclui todas as pastas e dispara alerta se destino estiver offline", async () => {
  const sent = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const s = String(url);
    if (s.startsWith("https://api.telegram.org/")) {
      sent.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    }
    // Simula destino offline no t.me
    return new Response(
      '<meta property="og:site_name" content="Telegram"><meta property="og:title" content="Telegram: Contact @Islandclub_bot">',
      { status: 200 }
    );
  };

  try {
    const now = Date.UTC(2026, 11, 8, 23, 0);
    const db = createMockDB([
      { bot: "sinfuldolls", occurred_at: now - 1000 },
      { bot: "boletimvelvet", occurred_at: now - 2000 },
      { bot: "hubTS", occurred_at: now - 3000 }
    ]);
    const env = {
      DESTINOS_KV: createMockKV(),
      DB: db,
      TELEGRAM_BOT_TOKEN: "tok",
      TELEGRAM_ADMIN_ID: "42",
      TELEGRAM_CHANNEL_ID: "-1001"
    };
    await dailyReport(env, now, { runHealthCheck: true });
    assert.ok(sent.length >= 2);
    assert.match(sent[0].text, /Trans:/);
    assert.match(sent[0].text, /vazados:/);
    assert.match(sent[0].text, /Soltos:/);
    assert.match(sent[1].text, /ALERTA: Destino possivelmente fora do ar/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("comandos /criarlote, /ver, /resumo, /saude e /ativarseguranca funcionam ponta a ponta", async () => {
  const sent = [];
  let setWebhookBody = null;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const s = String(url);
    if (s.endsWith("/setWebhook")) {
      setWebhookBody = JSON.parse(init.body);
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
    }
    if (s.startsWith("https://api.telegram.org/")) {
      sent.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    }
    return new Response(
      '<meta property="og:site_name" content="Telegram"><meta property="og:title" content="Island Club🏝"><div class="tgme_page_title">Island Club🏝</div>',
      { status: 200 }
    );
  };

  try {
    const now = Date.now();
    const kv = createMockKV();
    const db = createMockDB([
      { bot: "sinfuldolls", occurred_at: now - 1000 },
      { bot: "sinfuldolls", occurred_at: now - 2000 },
      { bot: "boletimvelvet", occurred_at: now - 3000 }
    ]);
    const env = {
      DESTINOS_KV: kv,
      DB: db,
      TELEGRAM_BOT_TOKEN: "12345:SECRET",
      TELEGRAM_ADMIN_ID: "42",
      TELEGRAM_CHANNEL_ID: "-1001"
    };
    const msg = text => ({ from: { id: 42 }, chat: { id: 42, type: "private" }, text });

    // /criarlote
    await handleCommand(
      env,
      msg("/criarlote Trans https://t.me/Islandclub_bot?start={nome} perfilA perfilB sinfuldolls"),
      "https://telelink-bot.ghostlab.cfd"
    );
    const cfg = await getConfig(env);
    assert.equal(cfg.destinos.perfilA, "https://t.me/Islandclub_bot?start=perfilA");
    assert.equal(cfg.destinos.perfilB, "https://t.me/Islandclub_bot?start=perfilB");
    assert.match(sent[0].text, /2 link\(s\) criados/);
    assert.match(sent[0].text, /sinfuldolls \(já existe\)/);

    // /ver
    await handleCommand(env, msg("/ver sinfuldolls"), "https://telelink-bot.ghostlab.cfd");
    const verMsg = sent[sent.length - 1].text;
    assert.match(verMsg, /https:\/\/telelink-bot\.ghostlab\.cfd\/sinfuldolls/);
    assert.match(verMsg, /2 hoje/);

    // /resumo
    await handleCommand(env, msg("/resumo"), "https://telelink-bot.ghostlab.cfd");
    const resumoMsg = sent[sent.length - 1].text;
    assert.match(resumoMsg, /Resumo Geral/);
    assert.match(resumoMsg, /Trans/);
    assert.match(resumoMsg, /vazados/);

    // /saude
    await handleCommand(env, msg("/saude"), "https://telelink-bot.ghostlab.cfd");
    const saudeMsg = sent[sent.length - 1].text;
    assert.match(saudeMsg, /Island Club/);
    assert.match(saudeMsg, /Todos os destinos confirmados online/);

    // /ativarseguranca
    await handleCommand(env, msg("/ativarseguranca"), "https://telelink-bot.ghostlab.cfd");
    assert.ok(setWebhookBody);
    assert.equal(setWebhookBody.url, "https://telelink-bot.ghostlab.cfd/webhook");
    assert.match(setWebhookBody.secret_token, /^[0-9a-f]{64}$/);
    assert.equal(await kv.get("webhook_secret_enabled"), "1");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("API /api/state e /api/health exigem Bearer token, retornam métricas e salvam config validada", async () => {
  const kv = createMockKV();
  const db = createMockDB();
  const env = {
    DESTINOS_KV: kv,
    DB: db,
    ADMIN_API_TOKEN: "studio-token-super-seguro"
  };
  const ctx = mockCtx();

  // Sem token -> 401
  const unauth = await worker.fetch(new Request("https://telelink-bot.ghostlab.cfd/api/state"), env, ctx);
  assert.equal(unauth.status, 401);

  // Preflight OPTIONS -> 204 com CORS
  const opt = await worker.fetch(
    new Request("https://telelink-bot.ghostlab.cfd/api/state", { method: "OPTIONS" }),
    env,
    ctx
  );
  assert.equal(opt.status, 204);
  assert.equal(opt.headers.get("access-control-allow-origin"), "*");

  // GET autenticado -> retorna config + stats + dailySeries
  const getRes = await worker.fetch(
    new Request("https://telelink-bot.ghostlab.cfd/api/state", {
      headers: { authorization: "Bearer studio-token-super-seguro" }
    }),
    env,
    ctx
  );
  assert.equal(getRes.status, 200);
  const state = await getRes.json();
  assert.equal(state.ok, true);
  assert.equal(Object.keys(state.config.destinos).length, 36);
  assert.equal(state.stats.dailySeries.length, 14);

  // PUT com destino inválido -> 400
  const badPut = await worker.fetch(
    new Request("https://telelink-bot.ghostlab.cfd/api/state", {
      method: "PUT",
      headers: {
        authorization: "Bearer studio-token-super-seguro",
        "content-type": "application/json"
      },
      body: JSON.stringify({ destinos: { teste: "https://evil.com/bot" }, grupos: {} })
    }),
    env,
    ctx
  );
  assert.equal(badPut.status, 400);

  // PUT válido com {nome} -> expande e persiste no KV
  const goodPut = await worker.fetch(
    new Request("https://telelink-bot.ghostlab.cfd/api/state", {
      method: "PUT",
      headers: {
        authorization: "Bearer studio-token-super-seguro",
        "content-type": "application/json"
      },
      body: JSON.stringify({
        destinos: { alpha: "https://t.me/Islandclub_bot?start={nome}" },
        grupos: { Trans: ["alpha"] },
        meta: { globalTemplate: "https://t.me/Islandclub_bot?start={nome}", folderTemplates: { Trans: "https://t.me/Islandclub_bot?start={nome}" } },
        notifyChannel: false
      })
    }),
    env,
    ctx
  );
  assert.equal(goodPut.status, 200);
  const saved = await getConfig(env);
  assert.equal(saved.destinos.alpha, "https://t.me/Islandclub_bot?start=alpha");
  assert.deepEqual(saved.grupos.Trans, ["alpha"]);
});

test("helpers auxiliares (rangeFor, formatDelta, splitMessage, resolveKeyCaseInsensitive, timingSafeEqual)", () => {
  assert.equal(formatDelta(120, 100), "▲ +20%");
  assert.equal(formatDelta(80, 100), "▼ -20%");
  assert.equal(formatDelta(10, 0), "novo");
  assert.equal(rangeFor("ontem").label, "ontem");
  assert.equal(rangeFor("invalido"), null);
  assert.equal(resolveKeyCaseInsensitive({ MidiasTS: "https://t.me/a" }, "midiasts"), "MidiasTS");
  assert.equal(resolveKeyCaseInsensitive({ MidiasTS: "https://t.me/a" }, "toString"), null);
  assert.equal(timingSafeEqual("abc", "abc"), true);
  assert.equal(timingSafeEqual("abc", "xyz"), false);
  const chunks = splitMessage("linha1\nlinha2\nlinha3", 13);
  assert.deepEqual(chunks, ["linha1\nlinha2", "linha3"]);
});
