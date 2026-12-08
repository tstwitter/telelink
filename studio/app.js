(function () {
  "use strict";

  const STORAGE_CONN = "telelink_studio_conn_v1";
  const STORAGE_DRAFT = "telelink_studio_draft_v1";
  const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
  const FORBIDDEN_NAMES = new Set([
    "", "api", "go", "config", "webhook", "setup-webhook", "health",
    "robots.txt", "favicon.ico", "__proto__", "constructor", "prototype",
    "todos", "all", "sempasta"
  ]);

  const DEMO_STATE = {
    config: {
      destinos: {
        hubTS: "https://t.me/Islandclub_bot?start=hubTS",
        sinfuldolls: "https://t.me/Islandclub_bot?start=sinfuldolls",
        Centraldoll_: "https://t.me/Islandclub_bot?start=Centraldoll_",
        Radartrans: "https://t.me/Islandclub_bot?start=Radartrans",
        boletimvelvet: "https://t.me/Islandclub_bot?start=boletimvelvet",
        midiasemfiltro: "https://t.me/Islandclub_bot?start=midiasemfiltro"
      },
      grupos: {
        Trans: ["sinfuldolls", "Centraldoll_", "Radartrans"],
        vazados: ["boletimvelvet", "midiasemfiltro"]
      },
      meta: {
        globalTemplate: "https://t.me/Islandclub_bot?start={nome}",
        folderTemplates: {
          Trans: "https://t.me/Islandclub_bot?start={nome}",
          vazados: "https://t.me/Islandclub_bot?start={nome}"
        }
      }
    },
    stats: {
      today: { sinfuldolls: 18, Centraldoll_: 11, Radartrans: 9, boletimvelvet: 14, hubTS: 6 },
      yesterday: { sinfuldolls: 14, Centraldoll_: 10, Radartrans: 12, boletimvelvet: 9, hubTS: 4 },
      d7: { sinfuldolls: 128, Centraldoll_: 84, Radartrans: 63, boletimvelvet: 95, midiasemfiltro: 27, hubTS: 41 },
      d30: { sinfuldolls: 492, Centraldoll_: 310, Radartrans: 245, boletimvelvet: 350, midiasemfiltro: 108, hubTS: 154 },
      dailySeries: Array.from({ length: 14 }, (_, i) => ({
        date: String(i + 1).padStart(2, "0") + "/12",
        clicks: Math.round(35 + Math.sin(i * 0.7) * 18 + i * 2.5)
      }))
    },
    publicBaseUrl: "https://tstwitter.github.io/telelink/",
    workerOrigin: "https://telelink-bot.ghostlab.cfd"
  };

  // --- GLOBAL APP STATE ---
  const app = {
    mode: "connecting", // "live" | "offline" | "connecting"
    conn: { workerUrl: "", adminToken: "" },
    config: { destinos: {}, grupos: {}, meta: { globalTemplate: null, folderTemplates: {} } },
    stats: { today: {}, yesterday: {}, d7: {}, d30: {}, dailySeries: [] },
    publicBaseUrl: "https://tstwitter.github.io/telelink/",
    workerOrigin: "https://telelink-bot.ghostlab.cfd",
    healthMap: new Map(), // probeUrl -> { status, title }
    customDestinations: [], // extra destination nodes added on canvas before wiring
    dirty: false,
    dirtyCount: 0,
    history: [],
    future: [],
    activeView: "canvas",
    folderFilter: "all",
    rankPeriod: "today",
    selectedNodeId: null,
    hoveredNodeId: null,
    selectedTableKeys: new Set(),
    flowEnabled: true,

    // Canvas geometry
    pan: { x: 24, y: 24 },
    zoom: 0.92,
    nodePositions: new Map(),
    nodeSizes: new Map(),
    graph: { nodes: [], cables: [] },
    draggingNode: null,
    panning: null,
    wiring: null,
    pulsePhase: 0
  };

  // --- HELPERS ---
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));

  function hasOwn(obj, k) {
    return obj != null && Object.prototype.hasOwnProperty.call(obj, k);
  }

  function clone(val) {
    return JSON.parse(JSON.stringify(val));
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtNum(n) {
    return new Intl.NumberFormat("pt-BR").format(Number(n || 0));
  }

  function fmtDelta(cur, prev) {
    if (!prev && !cur) return "estável";
    if (!prev && cur > 0) return "novo";
    const pct = Math.round(((cur - prev) / prev) * 100);
    if (pct > 0) return `▲ +${pct}%`;
    if (pct < 0) return `▼ ${pct}%`;
    return "0%";
  }

  function isValidName(name) {
    return typeof name === "string" && NAME_RE.test(name) && !FORBIDDEN_NAMES.has(name.toLowerCase());
  }

  function expandTemplate(tpl, key) {
    return String(tpl || "").trim().replace(/\{(nome|bot)\}/gi, key);
  }

  function isValidTg(url) {
    const s = String(url || "").trim();
    if (!s || s.length > 2048 || /[\s\\]/.test(s) || !s.startsWith("https://t.me/")) return false;
    try {
      const u = new URL(s);
      return u.protocol === "https:" && u.hostname === "t.me" && !u.port && !u.username && !u.password && u.pathname.length > 1;
    } catch {
      return false;
    }
  }

  function canonicalTargetUrl(dest) {
    try {
      const u = new URL(dest);
      return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
    } catch {
      return String(dest || "");
    }
  }

  function isBotTarget(probeUrl) {
    try {
      const p = new URL(probeUrl).pathname;
      return /^\/[A-Za-z0-9_]+bot$/i.test(p);
    } catch {
      return false;
    }
  }

  function formatDestLabel(probeUrl) {
    try {
      const p = new URL(probeUrl).pathname.slice(1);
      if (p.startsWith("+")) return `Convite ${p.slice(0, 12)}…`;
      return `@${p}`;
    } catch {
      return probeUrl;
    }
  }

  function templateForDestination(probeUrl, useStartParam = true) {
    if (useStartParam && isBotTarget(probeUrl)) {
      return `${probeUrl}?start={nome}`;
    }
    return probeUrl;
  }

  function getFolderOf(key) {
    for (const [folder, members] of Object.entries(app.config.grupos || {})) {
      if (Array.isArray(members) && members.includes(key)) return folder;
    }
    return null;
  }

  function getLooseKeys() {
    const grouped = new Set(Object.values(app.config.grupos || {}).flat());
    return Object.keys(app.config.destinos || {})
      .filter(k => !grouped.has(k))
      .sort((a, b) => a.localeCompare(b));
  }

  function publicUrl(key) {
    const base = app.publicBaseUrl || "https://tstwitter.github.io/telelink/";
    return `${base}?bot=${encodeURIComponent(key)}`;
  }

  function shortUrl(key) {
    const origin = (app.conn.workerUrl || app.workerOrigin || "https://telelink-bot.ghostlab.cfd").replace(/\/+$/, "");
    return `${origin}/${encodeURIComponent(key)}`;
  }

  function toast(message, kind = "info") {
    const stack = $("#toasts");
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transform = "translateY(6px)";
      el.style.transition = "all .2s ease";
      setTimeout(() => el.remove(), 220);
    }, 2800);
  }

  async function copyText(text, label = "Copiado!") {
    try {
      await navigator.clipboard.writeText(text);
      toast(label, "ok");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      toast(label, "ok");
    }
  }

  // --- STATE MUTATION & UNDO/REDO ---
  function mutateConfig(description, mutator) {
    app.history.push(clone(app.config));
    if (app.history.length > 40) app.history.shift();
    app.future = [];
    mutator(app.config);
    app.dirty = true;
    app.dirtyCount += 1;
    persistLocalDraft();
    renderAll();
    if (description) toast(description, "ok");
  }

  function undo() {
    if (!app.history.length) return;
    app.future.push(clone(app.config));
    app.config = app.history.pop();
    app.dirty = true;
    persistLocalDraft();
    renderAll();
    toast("Alteração desfeita");
  }

  function redo() {
    if (!app.future.length) return;
    app.history.push(clone(app.config));
    app.config = app.future.pop();
    app.dirty = true;
    persistLocalDraft();
    renderAll();
    toast("Alteração refeita");
  }

  function persistLocalDraft() {
    try {
      if (app.mode === "offline") {
        localStorage.setItem(STORAGE_DRAFT, JSON.stringify(app.config));
      }
    } catch {
      // ignore storage quota errors
    }
  }

  // --- CONNECTION & API ---
  function loadSavedConn() {
    try {
      const raw = localStorage.getItem(STORAGE_CONN);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.workerUrl === "string") return parsed;
      }
    } catch {
      // ignore
    }
    return { workerUrl: "", adminToken: "" };
  }

  function saveConn(conn) {
    app.conn = {
      workerUrl: String(conn.workerUrl || "").trim().replace(/\/+$/, ""),
      adminToken: String(conn.adminToken || "").trim()
    };
    try {
      localStorage.setItem(STORAGE_CONN, JSON.stringify(app.conn));
    } catch {
      // ignore
    }
  }

  async function tryLocalBoot() {
    if (!["127.0.0.1", "localhost"].includes(window.location.hostname)) return null;
    try {
      const res = await fetch("./local-boot.json", { cache: "no-store" });
      if (!res.ok) return null;
      const data = await res.json();
      if (data && data.workerUrl && data.adminToken) return data;
    } catch {
      // ignore
    }
    return null;
  }

  async function syncFromWorker(silent = false) {
    if (!app.conn.workerUrl || !app.conn.adminToken) {
      loadOfflineMode();
      return false;
    }
    try {
      const res = await fetch(`${app.conn.workerUrl}/api/state`, {
        headers: { Authorization: `Bearer ${app.conn.adminToken}` },
        cache: "no-store"
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data.ok || !data.config) throw new Error("Resposta inválida");
      app.mode = "live";
      app.config = data.config;
      app.stats = data.stats || app.stats;
      app.publicBaseUrl = data.publicBaseUrl || app.publicBaseUrl;
      app.workerOrigin = data.workerOrigin || app.conn.workerUrl;
      app.dirty = false;
      app.dirtyCount = 0;
      app.history = [];
      app.future = [];
      app.nodePositions.clear();
      renderAll();
      setTimeout(fitToView, 60);
      if (!silent) toast("Sincronizado ao vivo com a Cloudflare", "ok");
      return true;
    } catch (err) {
      loadOfflineMode();
      if (!silent) toast(`Não foi possível conectar ao Worker (${err.message}). Modo local ativado.`, "err");
      return false;
    }
  }

  function loadOfflineMode() {
    app.mode = "offline";
    try {
      const draft = localStorage.getItem(STORAGE_DRAFT);
      if (draft) {
        app.config = JSON.parse(draft);
      } else {
        app.config = clone(DEMO_STATE.config);
      }
    } catch {
      app.config = clone(DEMO_STATE.config);
    }
    app.stats = clone(DEMO_STATE.stats);
    app.dirty = false;
    app.dirtyCount = 0;
    app.nodePositions.clear();
    renderAll();
    setTimeout(fitToView, 60);
  }

  async function publishToCloudflare() {
    if (app.mode !== "live") {
      openConnectionModal();
      toast("Conecte um Worker para publicar ao vivo ou exporte o config.json.", "info");
      return;
    }
    const btn = $("#btn-publish");
    btn.disabled = true;
    $("#publish-label").textContent = "Publicando…";
    try {
      const res = await fetch(`${app.conn.workerUrl}/api/state`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${app.conn.adminToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          destinos: app.config.destinos,
          grupos: app.config.grupos,
          meta: app.config.meta,
          notifyChannel: true
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      app.config = data.config;
      app.dirty = false;
      app.dirtyCount = 0;
      renderAll();
      toast(`⚡ Publicado na Cloudflare (${data.count} links ao vivo)!`, "ok");
    } catch (err) {
      toast(`Erro ao publicar: ${err.message}`, "err");
    } finally {
      btn.disabled = false;
      updateHeaderUI();
    }
  }

  async function runHealthCheck() {
    if (app.mode !== "live") {
      toast("Checagem ao vivo requer conexão com o Worker.", "info");
      return;
    }
    toast("Verificando destinos no Telegram…");
    try {
      const res = await fetch(`${app.conn.workerUrl}/api/health`, {
        method: "POST",
        headers: { Authorization: `Bearer ${app.conn.adminToken}` }
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      for (const item of data.results || []) {
        app.healthMap.set(canonicalTargetUrl(item.url), item);
      }
      renderCanvasNodes();
      if (app.selectedNodeId) renderInspector();
      const off = (data.results || []).filter(r => r.status === "offline").length;
      const unk = (data.results || []).filter(r => r.status === "unknown").length;
      if (off) toast(`🚨 ${off} destino(s) parecem offline!`, "err");
      else if (unk) toast(`⚠️ ${unk} destino(s) inconclusivos pelo edge do t.me.`, "info");
      else toast("✅ Todos os destinos confirmados online!", "ok");
    } catch (err) {
      toast(`Falha ao verificar saúde: ${err.message}`, "err");
    }
  }

  // --- GRAPH CONSTRUCTION & AUTO-LAYOUT ---
  function buildGraph() {
    const destinos = app.config.destinos || {};
    const grupos = app.config.grupos || {};
    const filter = app.folderFilter;

    const nodes = [];
    const cables = [];

    const folderNames = Object.keys(grupos).sort((a, b) => a.localeCompare(b));
    const looseKeys = getLooseKeys();

    // Determine visible profile keys
    const visibleFolders = filter === "all"
      ? folderNames
      : filter === "__loose__"
        ? []
        : folderNames.filter(f => f === filter);

    const visibleProfiles = [];
    for (const f of visibleFolders) {
      const members = (grupos[f] || []).filter(k => hasOwn(destinos, k));
      for (const key of members) {
        visibleProfiles.push({ key, folder: f });
      }
    }
    if (filter === "all" || filter === "__loose__") {
      for (const key of looseKeys) {
        visibleProfiles.push({ key, folder: null });
      }
    }

    // Collect unique destinations + custom unattached destinations
    const destSet = new Map(); // probeUrl -> { probeUrl, keys: [], folders: Set }
    for (const item of visibleProfiles) {
      const probe = canonicalTargetUrl(destinos[item.key]);
      if (!destSet.has(probe)) destSet.set(probe, { probeUrl: probe, keys: [], folders: new Set() });
      destSet.get(probe).keys.push(item.key);
      if (item.folder) destSet.get(probe).folders.add(item.folder);
    }
    for (const custom of app.customDestinations) {
      const probe = canonicalTargetUrl(custom);
      if (isValidTg(probe) && !destSet.has(probe)) {
        destSet.set(probe, { probeUrl: probe, keys: [], folders: new Set() });
      }
    }

    // Build profile nodes
    const colProfileX = 256;
    const colFolderX = 636;
    const colDestX = 1044;
    const profileGap = 82;

    let curY = 48;
    const folderMemberYs = new Map();

    // Group visible profiles by folder, then loose
    let lastGroup = "__init__";
    for (const item of visibleProfiles) {
      const groupTag = item.folder || "__loose__";
      if (lastGroup !== "__init__" && groupTag !== lastGroup) {
        curY += 36;
      }
      lastGroup = groupTag;
      const id = `profile:${item.key}`;
      if (!app.nodePositions.has(id)) {
        app.nodePositions.set(id, { x: colProfileX, y: curY });
      }
      const pos = app.nodePositions.get(id);
      if (item.folder) {
        if (!folderMemberYs.has(item.folder)) folderMemberYs.set(item.folder, []);
        folderMemberYs.get(item.folder).push(pos.y);
      }
      nodes.push({
        id,
        type: "profile",
        key: item.key,
        folder: item.folder,
        dest: destinos[item.key],
        probe: canonicalTargetUrl(destinos[item.key]),
        x: pos.x,
        y: pos.y
      });
      curY += profileGap;
    }

    // Build folder router nodes
    let fallbackFolderY = 80;
    for (const f of visibleFolders) {
      const id = `folder:${f}`;
      const members = (grupos[f] || []).filter(k => hasOwn(destinos, k));
      if (!app.nodePositions.has(id)) {
        const ys = folderMemberYs.get(f) || [];
        const avgY = ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length - 28 : fallbackFolderY;
        app.nodePositions.set(id, { x: colFolderX, y: Math.max(40, Math.round(avgY)) });
      }
      fallbackFolderY += 190;
      const pos = app.nodePositions.get(id);
      nodes.push({
        id,
        type: "folder",
        folder: f,
        members,
        x: pos.x,
        y: pos.y
      });
    }

    // Build destination nodes
    const destList = [...destSet.values()];
    const totalHeight = Math.max(curY - 48, 260);
    destList.forEach((d, idx) => {
      const id = `dest:${d.probeUrl}`;
      if (!app.nodePositions.has(id)) {
        const spacing = 190;
        const startY = Math.max(60, Math.round(totalHeight / 2 - ((destList.length - 1) * spacing) / 2 - 40));
        app.nodePositions.set(id, { x: colDestX, y: startY + idx * spacing });
      }
      const pos = app.nodePositions.get(id);
      nodes.push({
        id,
        type: "dest",
        probeUrl: d.probeUrl,
        keys: d.keys,
        x: pos.x,
        y: pos.y
      });
    });

    // Build cables:
    // 1. Profile -> Folder Router (for grouped profiles)
    // 2. Folder Router -> Destination (1 cable per unique destination used by that folder!)
    // 3. Profile -> Destination directly (for loose profiles)
    const folderDestSeen = new Set();
    for (const item of visibleProfiles) {
      const pId = `profile:${item.key}`;
      const dId = `dest:${canonicalTargetUrl(destinos[item.key])}`;
      const traffic = (app.stats.today?.[item.key] || 0) + (app.stats.d7?.[item.key] || 0) * 0.25;
      if (item.folder) {
        const fId = `folder:${item.folder}`;
        cables.push({ id: `${pId}->${fId}`, from: pId, to: fId, kind: "pf", weight: traffic });
        const fdKey = `${fId}->${dId}`;
        if (!folderDestSeen.has(fdKey)) {
          folderDestSeen.add(fdKey);
          const fMembers = (grupos[item.folder] || []).filter(k => canonicalTargetUrl(destinos[k]) === canonicalTargetUrl(destinos[item.key]));
          const fTraffic = fMembers.reduce((s, k) => s + (app.stats.today?.[k] || 0) + (app.stats.d7?.[k] || 0) * 0.15, 0);
          cables.push({ id: fdKey, from: fId, to: dId, kind: "fd", weight: fTraffic });
        }
      } else {
        cables.push({ id: `${pId}->${dId}`, from: pId, to: dId, kind: "direct", weight: traffic });
      }
    }

    app.graph = { nodes, cables };
  }

  function autoLayout() {
    app.nodePositions.clear();
    buildGraph();
    renderCanvasNodes();
    renderCables();
    drawMinimap();
    fitToView();
    toast("Canvas reorganizado", "ok");
  }

  // --- RENDERING ---
  function renderAll() {
    updateHeaderUI();
    renderFolderFilters();
    buildGraph();
    renderCanvasNodes();
    renderCables();
    drawMinimap();
    renderTableView();
    renderTelemetryView();
    renderInspector();
  }

  function updateHeaderUI() {
    const keys = Object.keys(app.config.destinos || {});
    const totalToday = keys.reduce((s, k) => s + (app.stats.today?.[k] || 0), 0);
    const total7d = keys.reduce((s, k) => s + (app.stats.d7?.[k] || 0), 0);

    $("#kpi-links").textContent = fmtNum(keys.length);
    $("#kpi-today").textContent = fmtNum(totalToday);
    $("#kpi-7d").textContent = fmtNum(total7d);

    const connPill = $("#btn-connection");
    connPill.classList.remove("live", "offline");
    if (app.mode === "live") {
      connPill.classList.add("live");
      const host = app.conn.workerUrl.replace(/^https?:\/\//, "");
      $("#conn-label").textContent = `AO VIVO · ${host}`;
    } else {
      connPill.classList.add("offline");
      $("#conn-label").textContent = "MODO LOCAL · Conectar / Exportar";
    }

    const pub = $("#btn-publish");
    pub.classList.toggle("dirty", app.dirty);
    if (app.mode === "live") {
      $("#publish-label").textContent = app.dirty
        ? `Publicar (${app.dirtyCount})`
        : "Sincronizado";
    } else {
      $("#publish-label").textContent = app.dirty ? "Exportar / Conectar" : "Modo Gratuito";
    }

    $("#btn-undo").disabled = app.history.length === 0;
    $("#btn-redo").disabled = app.future.length === 0;
  }

  function renderFolderFilters() {
    const wrap = $("#folder-filters");
    const destinos = app.config.destinos || {};
    const grupos = app.config.grupos || {};
    const total = Object.keys(destinos).length;
    const looseCount = getLooseKeys().length;

    const pills = [{ id: "all", label: "Todos", count: total }];
    for (const f of Object.keys(grupos).sort((a, b) => a.localeCompare(b))) {
      const cnt = (grupos[f] || []).filter(k => hasOwn(destinos, k)).length;
      pills.push({ id: f, label: f, count: cnt });
    }
    if (looseCount > 0) {
      pills.push({ id: "__loose__", label: "Soltos", count: looseCount });
    }

    wrap.innerHTML = pills
      .map(
        p =>
          `<button type="button" class="filter-pill ${app.folderFilter === p.id ? "active" : ""}" data-filter="${escapeHtml(p.id)}">${escapeHtml(p.label)} <span class="cnt">${p.count}</span></button>`
      )
      .join("");

    wrap.querySelectorAll(".filter-pill").forEach(btn => {
      btn.addEventListener("click", () => {
        app.folderFilter = btn.dataset.filter;
        app.nodePositions.clear();
        renderFolderFilters();
        buildGraph();
        renderCanvasNodes();
        renderCables();
        drawMinimap();
        fitToView();
      });
    });
  }

  function renderCanvasNodes() {
    const layer = $("#nodes-layer");
    layer.innerHTML = "";
    const todayMap = app.stats.today || {};
    const yestMap = app.stats.yesterday || {};
    const d7Map = app.stats.d7 || {};

    for (const node of app.graph.nodes) {
      const el = document.createElement("div");
      el.className = `wf-node node-${node.type}`;
      el.dataset.id = node.id;
      el.style.left = `${node.x}px`;
      el.style.top = `${node.y}px`;
      if (app.selectedNodeId === node.id) el.classList.add("selected");

      if (node.type === "profile") {
        const t = todayMap[node.key] || 0;
        const w = d7Map[node.key] || 0;
        el.innerHTML = `
          <div class="node-stripe"></div>
          <div class="node-head">
            <span class="node-handle">@${escapeHtml(node.key)}</span>
            <button type="button" class="mini-copy-btn" data-copy="${escapeHtml(node.key)}" title="Copiar link fixo">copiar</button>
          </div>
          <div class="node-sub">${escapeHtml(formatDestLabel(node.probe))}</div>
          <div class="node-meta-row">
            <span class="metric-chip ${t + w === 0 ? "zero" : ""}">${fmtNum(t)} hoje · ${fmtNum(w)} 7d</span>
            <span class="node-sub" style="margin:0">${node.folder ? escapeHtml(node.folder) : "solto"}</span>
          </div>
          <div class="port port-out" data-port="out" data-node="${escapeHtml(node.id)}" title="Arraste para mover de pasta ou trocar destino"></div>
        `;
      } else if (node.type === "folder") {
        const members = node.members;
        const fToday = members.reduce((s, k) => s + (todayMap[k] || 0), 0);
        const fYest = members.reduce((s, k) => s + (yestMap[k] || 0), 0);
        const f7d = members.reduce((s, k) => s + (d7Map[k] || 0), 0);
        const tpl = app.config.meta?.folderTemplates?.[node.folder] ||
          (members.length ? app.config.destinos[members[0]] : "—");
        el.innerHTML = `
          <div class="node-stripe"></div>
          <div class="node-head">
            <span class="node-title">📁 ${escapeHtml(node.folder)}</span>
            <span class="folder-badge">ROUTER · ${members.length}</span>
          </div>
          <div class="router-stats">
            <div><span class="r-stat-lbl">HOJE</span><span class="r-stat-val accent-lime">${fmtNum(fToday)}</span></div>
            <div><span class="r-stat-lbl">VS ONTEM</span><span class="r-stat-val" style="font-size:11px;margin-top:4px">${escapeHtml(fmtDelta(fToday, fYest))}</span></div>
            <div><span class="r-stat-lbl">7 DIAS</span><span class="r-stat-val accent-cyan">${fmtNum(f7d)}</span></div>
          </div>
          <div class="router-tpl" title="${escapeHtml(tpl)}">${escapeHtml(tpl)}</div>
          <div class="port port-in" data-port="in" data-node="${escapeHtml(node.id)}"></div>
          <div class="port port-out" data-port="out" data-node="${escapeHtml(node.id)}" title="Arraste para redirecionar toda a pasta"></div>
        `;
      } else if (node.type === "dest") {
        const dToday = node.keys.reduce((s, k) => s + (todayMap[k] || 0), 0);
        const d7d = node.keys.reduce((s, k) => s + (d7Map[k] || 0), 0);
        const health = app.healthMap.get(node.probeUrl);
        const hClass = health ? health.status : "";
        const hText = health
          ? (health.status === "online" ? `● ${health.title || "Online"}` : health.status === "offline" ? "✕ Offline" : "● Inconclusivo")
          : "● Telegram";
        const isBot = isBotTarget(node.probeUrl);
        el.innerHTML = `
          <div class="node-stripe"></div>
          <div class="node-head">
            <span class="node-title">${isBot ? "🤖" : "🔗"} ${escapeHtml(formatDestLabel(node.probeUrl))}</span>
            <span class="dest-health ${hClass}">${escapeHtml(hText)}</span>
          </div>
          <div class="node-sub" style="margin-top:5px">${escapeHtml(node.probeUrl)}${isBot ? "?start={nome}" : ""}</div>
          <div class="router-stats">
            <div><span class="r-stat-lbl">ROTAS</span><span class="r-stat-val">${node.keys.length}</span></div>
            <div><span class="r-stat-lbl">HOJE</span><span class="r-stat-val accent-lime">${fmtNum(dToday)}</span></div>
            <div><span class="r-stat-lbl">7 DIAS</span><span class="r-stat-val accent-cyan">${fmtNum(d7d)}</span></div>
          </div>
          <div class="port port-in" data-port="in" data-node="${escapeHtml(node.id)}"></div>
        `;
      }

      // Copy button shortcut on profile node
      const copyBtn = el.querySelector(".mini-copy-btn");
      if (copyBtn) {
        copyBtn.addEventListener("pointerdown", e => e.stopPropagation());
        copyBtn.addEventListener("click", e => {
          e.stopPropagation();
          copyText(publicUrl(copyBtn.dataset.copy), `Link de @${copyBtn.dataset.copy} copiado!`);
        });
      }

      // Hover path highlighting
      el.addEventListener("pointerenter", () => {
        if (!app.draggingNode && !app.wiring) {
          app.hoveredNodeId = node.id;
          applyHighlight();
        }
      });
      el.addEventListener("pointerleave", () => {
        if (app.hoveredNodeId === node.id) {
          app.hoveredNodeId = null;
          applyHighlight();
        }
      });

      // Port wiring start
      const outPort = el.querySelector(".port-out");
      if (outPort) {
        outPort.addEventListener("pointerdown", e => {
          e.stopPropagation();
          startWiring(node, e);
        });
      }

      // Node drag / select
      el.addEventListener("pointerdown", e => {
        if (e.button !== 0 || e.target.closest(".port") || e.target.closest("button")) return;
        e.stopPropagation();
        startNodeDrag(node, el, e);
      });

      layer.appendChild(el);
      app.nodeSizes.set(node.id, { w: el.offsetWidth, h: el.offsetHeight });
    }

    $("#hud-cables").textContent = `${app.graph.cables.length} rotas`;
    applyTransform();
    applyHighlight();
  }

  function getPortPoint(nodeId, side) {
    const pos = app.nodePositions.get(nodeId);
    const size = app.nodeSizes.get(nodeId) || { w: 260, h: 80 };
    if (!pos) return { x: 0, y: 0 };
    return {
      x: side === "out" ? pos.x + size.w : pos.x,
      y: pos.y + size.h / 2
    };
  }

  function bezierPath(a, b) {
    const dx = Math.max(70, Math.abs(b.x - a.x) * 0.48);
    return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
  }

  function cubicPoint(a, b, t) {
    const dx = Math.max(70, Math.abs(b.x - a.x) * 0.48);
    const p0 = a;
    const p1 = { x: a.x + dx, y: a.y };
    const p2 = { x: b.x - dx, y: b.y };
    const p3 = b;
    const mt = 1 - t;
    const mt2 = mt * mt;
    const t2 = t * t;
    return {
      x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
      y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y
    };
  }

  function renderCables() {
    const group = $("#cables-layer");
    group.innerHTML = "";
    for (const c of app.graph.cables) {
      const a = getPortPoint(c.from, "out");
      const b = getPortPoint(c.to, "in");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", bezierPath(a, b));
      path.setAttribute("class", `cable-path kind-${c.kind}`);
      path.dataset.from = c.from;
      path.dataset.to = c.to;
      group.appendChild(path);
    }
    applyHighlight();
  }

  function getConnectedSet(rootId) {
    const relatedNodes = new Set([rootId]);
    const relatedCables = new Set();
    // Forward pass
    let grew = true;
    while (grew) {
      grew = false;
      for (const c of app.graph.cables) {
        if (relatedNodes.has(c.from) && !relatedNodes.has(c.to)) {
          relatedNodes.add(c.to);
          grew = true;
        }
        if (relatedNodes.has(c.from) && relatedNodes.has(c.to)) {
          relatedCables.add(c.id);
        }
      }
    }
    // Backward pass
    grew = true;
    while (grew) {
      grew = false;
      for (const c of app.graph.cables) {
        if (relatedNodes.has(c.to) && !relatedNodes.has(c.from)) {
          relatedNodes.add(c.from);
          grew = true;
        }
        if (relatedNodes.has(c.from) && relatedNodes.has(c.to)) {
          relatedCables.add(c.id);
        }
      }
    }
    return { relatedNodes, relatedCables };
  }

  function applyHighlight() {
    const focusId = app.hoveredNodeId || app.selectedNodeId;
    const nodeEls = $$("#nodes-layer .wf-node");
    const cableEls = $$("#cables-layer .cable-path");
    if (!focusId) {
      nodeEls.forEach(el => el.classList.remove("dimmed"));
      cableEls.forEach(el => el.classList.remove("dimmed", "highlighted"));
      return;
    }
    const { relatedNodes } = getConnectedSet(focusId);
    nodeEls.forEach(el => {
      el.classList.toggle("dimmed", !relatedNodes.has(el.dataset.id));
    });
    cableEls.forEach(el => {
      const active = relatedNodes.has(el.dataset.from) && relatedNodes.has(el.dataset.to);
      el.classList.toggle("highlighted", active);
      el.classList.toggle("dimmed", !active);
    });
  }

  // Animated signal pulses along active routes
  function animatePulses() {
    const layer = $("#pulses-layer");
    if (app.activeView === "canvas" && app.flowEnabled && app.graph.cables.length) {
      app.pulsePhase = (app.pulsePhase + 0.0055) % 1;
      layer.innerHTML = "";
      const activeCables = app.graph.cables.filter(c => c.kind === "fd" || c.weight > 0).slice(0, 28);
      const list = activeCables.length ? activeCables : app.graph.cables.slice(0, 12);
      list.forEach((c, idx) => {
        const a = getPortPoint(c.from, "out");
        const b = getPortPoint(c.to, "in");
        const speed = c.kind === "fd" ? 1.35 : (1 + Math.min(1.5, c.weight / 20));
        const t = (app.pulsePhase * speed + idx * 0.17) % 1;
        const pt = cubicPoint(a, b, t);
        const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        dot.setAttribute("cx", pt.x.toFixed(1));
        dot.setAttribute("cy", pt.y.toFixed(1));
        dot.setAttribute("r", c.kind === "fd" ? "3.6" : "2.5");
        dot.setAttribute("class", `pulse-dot ${c.kind === "fd" ? "dest-pulse" : ""}`);
        layer.appendChild(dot);
      });
    } else if (layer.childNodes.length) {
      layer.innerHTML = "";
    }
    requestAnimationFrame(animatePulses);
  }

  // --- PAN, ZOOM, DRAG, WIRING & MINIMAP ---
  function applyTransform() {
    const world = $("#canvas-world");
    world.style.transform = `translate3d(${app.pan.x}px, ${app.pan.y}px, 0) scale(${app.zoom})`;
    const grid = $("#canvas-grid");
    const step = 24 * app.zoom;
    grid.style.backgroundSize = `${step}px ${step}px`;
    grid.style.backgroundPosition = `${app.pan.x}px ${app.pan.y}px`;
    $("#zoom-readout").textContent = `${Math.round(app.zoom * 100)}%`;
    $("#hud-coords").textContent = `X ${Math.round(-app.pan.x)} · Y ${Math.round(-app.pan.y)}`;
    drawMinimap();
  }

  function screenToWorld(clientX, clientY) {
    const rect = $("#canvas-viewport").getBoundingClientRect();
    return {
      x: (clientX - rect.left - app.pan.x) / app.zoom,
      y: (clientY - rect.top - app.pan.y) / app.zoom
    };
  }

  function fitToView() {
    const vp = $("#canvas-viewport");
    const rect = vp.getBoundingClientRect();
    if (!rect.width || !rect.height || !app.graph.nodes.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of app.graph.nodes) {
      const p = app.nodePositions.get(n.id) || { x: n.x, y: n.y };
      const s = app.nodeSizes.get(n.id) || { w: 260, h: 90 };
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + s.w);
      maxY = Math.max(maxY, p.y + s.h);
    }
    const leftPad = rect.width > 980 ? 245 : 32;
    const rightPad = $("#inspector").classList.contains("open") ? 36 : 48;
    const availW = Math.max(300, rect.width - leftPad - rightPad);
    const availH = Math.max(240, rect.height - 96);
    const scale = Math.min(1.05, Math.max(0.18, Math.min(availW / (maxX - minX + 48), availH / (maxY - minY + 48))));
    app.zoom = scale;
    app.pan.x = Math.round(leftPad + (availW - (maxX - minX) * scale) / 2 - minX * scale);
    app.pan.y = Math.round(44 + (availH - (maxY - minY) * scale) / 2 - minY * scale);
    applyTransform();
  }

  function drawMinimap() {
    const canvas = $("#minimap");
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    if (!app.graph.nodes.length) return;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of app.graph.nodes) {
      const p = app.nodePositions.get(n.id) || { x: n.x, y: n.y };
      const s = app.nodeSizes.get(n.id) || { w: 260, h: 90 };
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + s.w);
      maxY = Math.max(maxY, p.y + s.h);
    }
    const pad = 80;
    minX -= pad; minY -= pad; maxX += pad; maxY += pad;
    const scale = Math.min(W / (maxX - minX), H / (maxY - minY));
    const ox = (W - (maxX - minX) * scale) / 2 - minX * scale;
    const oy = (H - (maxY - minY) * scale) / 2 - minY * scale;

    for (const n of app.graph.nodes) {
      const p = app.nodePositions.get(n.id) || { x: n.x, y: n.y };
      const s = app.nodeSizes.get(n.id) || { w: 260, h: 90 };
      ctx.fillStyle = n.type === "profile" ? "#a3e635" : n.type === "folder" ? "#f59e0b" : "#22d3ee";
      ctx.globalAlpha = 0.78;
      ctx.fillRect(p.x * scale + ox, p.y * scale + oy, Math.max(4, s.w * scale), Math.max(3, s.h * scale));
    }
    ctx.globalAlpha = 1;
    // Viewport rect
    const vp = $("#canvas-viewport").getBoundingClientRect();
    const vx = (-app.pan.x / app.zoom) * scale + ox;
    const vy = (-app.pan.y / app.zoom) * scale + oy;
    const vw = (vp.width / app.zoom) * scale;
    const vh = (vp.height / app.zoom) * scale;
    ctx.strokeStyle = "rgba(238, 242, 248, 0.75)";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(vx, vy, vw, vh);
  }

  function startNodeDrag(node, el, e) {
    const startPt = screenToWorld(e.clientX, e.clientY);
    const orig = app.nodePositions.get(node.id) || { x: node.x, y: node.y };
    let moved = false;
    app.draggingNode = { node, el, startPt, orig };

    function onMove(ev) {
      const pt = screenToWorld(ev.clientX, ev.clientY);
      const dx = pt.x - startPt.x;
      const dy = pt.y - startPt.y;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
      if (!moved) return;
      const nx = Math.round(orig.x + dx);
      const ny = Math.round(orig.y + dy);
      app.nodePositions.set(node.id, { x: nx, y: ny });
      el.style.left = `${nx}px`;
      el.style.top = `${ny}px`;
      renderCables();
      drawMinimap();
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      app.draggingNode = null;
      if (!moved) {
        selectNode(node.id);
      }
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function startWiring(sourceNode, e) {
    const vp = $("#canvas-viewport");
    vp.classList.add("wiring");
    const dragPath = $("#drag-cable");
    dragPath.hidden = false;
    const startPort = getPortPoint(sourceNode.id, "out");
    let dropTargetNode = null;

    app.wiring = { sourceNode };

    function updateWire(ev) {
      const cur = screenToWorld(ev.clientX, ev.clientY);
      dragPath.setAttribute("d", bezierPath(startPort, cur));

      // Detect valid drop targets
      $$("#nodes-layer .wf-node.drop-target").forEach(el => el.classList.remove("drop-target"));
      dropTargetNode = null;
      const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".wf-node");
      if (hit && hit.dataset.id !== sourceNode.id) {
        const target = app.graph.nodes.find(n => n.id === hit.dataset.id);
        const valid =
          (sourceNode.type === "profile" && (target?.type === "folder" || target?.type === "dest")) ||
          (sourceNode.type === "folder" && target?.type === "dest");
        if (valid) {
          hit.classList.add("drop-target");
          dropTargetNode = target;
        }
      }
    }

    updateWire(e);

    function onUp() {
      window.removeEventListener("pointermove", updateWire);
      window.removeEventListener("pointerup", onUp);
      vp.classList.remove("wiring");
      dragPath.hidden = true;
      $$("#nodes-layer .wf-node.drop-target").forEach(el => el.classList.remove("drop-target"));
      app.wiring = null;

      if (dropTargetNode) {
        applyCableConnection(sourceNode, dropTargetNode);
      }
    }

    window.addEventListener("pointermove", updateWire);
    window.addEventListener("pointerup", onUp);
  }

  function applyCableConnection(source, target) {
    if (source.type === "profile" && target.type === "folder") {
      mutateConfig(`@${source.key} movido para pasta ${target.folder}`, cfg => {
        for (const f of Object.keys(cfg.grupos)) {
          cfg.grupos[f] = cfg.grupos[f].filter(k => k !== source.key);
        }
        (cfg.grupos[target.folder] ||= []).push(source.key);
        const tpl = cfg.meta?.folderTemplates?.[target.folder];
        if (tpl) {
          const resolved = expandTemplate(tpl, source.key);
          if (isValidTg(resolved)) cfg.destinos[source.key] = resolved;
        }
      });
    } else if (source.type === "profile" && target.type === "dest") {
      const tpl = templateForDestination(target.probeUrl, true);
      const nextUrl = expandTemplate(tpl, source.key);
      mutateConfig(`@${source.key} → ${formatDestLabel(target.probeUrl)}`, cfg => {
        cfg.destinos[source.key] = nextUrl;
      });
    } else if (source.type === "folder" && target.type === "dest") {
      const tpl = templateForDestination(target.probeUrl, true);
      mutateConfig(`Pasta ${source.folder} inteira → ${formatDestLabel(target.probeUrl)}`, cfg => {
        const members = (cfg.grupos[source.folder] || []).filter(k => hasOwn(cfg.destinos, k));
        for (const key of members) {
          cfg.destinos[key] = expandTemplate(tpl, key);
        }
        cfg.meta ||= { globalTemplate: null, folderTemplates: {} };
        cfg.meta.folderTemplates[source.folder] = tpl;
      });
    }
  }

  // --- INSPECTOR ---
  function selectNode(nodeId) {
    app.selectedNodeId = nodeId;
    $$("#nodes-layer .wf-node").forEach(el => {
      el.classList.toggle("selected", el.dataset.id === nodeId);
    });
    $("#inspector").classList.toggle("open", Boolean(nodeId));
    applyHighlight();
    renderInspector();
  }

  function renderInspector() {
    const panel = $("#inspector");
    const body = $("#insp-body");
    if (!app.selectedNodeId) {
      panel.classList.remove("open");
      return;
    }
    const node = app.graph.nodes.find(n => n.id === app.selectedNodeId);
    if (!node) {
      app.selectedNodeId = null;
      panel.classList.remove("open");
      return;
    }
    panel.classList.add("open");

    if (node.type === "profile") {
      const key = node.key;
      const dest = app.config.destinos[key];
      const folder = getFolderOf(key) || "";
      const folders = Object.keys(app.config.grupos || {}).sort();
      const t = app.stats.today?.[key] || 0;
      const w = app.stats.d7?.[key] || 0;
      const m = app.stats.d30?.[key] || 0;

      $("#insp-badge").textContent = "PERFIL DO X / FONTE";
      $("#insp-title").textContent = `@${key}`;
      body.innerHTML = `
        <div class="insp-stats-grid">
          <div class="insp-stat-box"><span class="lbl">HOJE</span><span class="val accent-lime">${fmtNum(t)}</span></div>
          <div class="insp-stat-box"><span class="lbl">7 DIAS</span><span class="val accent-cyan">${fmtNum(w)}</span></div>
          <div class="insp-stat-box"><span class="lbl">30 DIAS</span><span class="val">${fmtNum(m)}</span></div>
        </div>

        <div class="field">
          <label>Link Fixo (GitHub Pages)</label>
          <div class="copy-box">
            <code>${escapeHtml(publicUrl(key))}</code>
            <button type="button" class="mini-copy-btn" id="insp-copy-pub">copiar</button>
          </div>
        </div>

        <div class="field">
          <label>Link Direto Curto (0ms / sem tela)</label>
          <div class="copy-box">
            <code>${escapeHtml(shortUrl(key))}</code>
            <button type="button" class="mini-copy-btn" id="insp-copy-short">copiar</button>
          </div>
        </div>

        <div class="divider"></div>

        <div class="field">
          <label>Nome / Slug do Perfil</label>
          <input id="insp-slug" class="mono" value="${escapeHtml(key)}">
          <span class="field-hint">Se renomear e o destino tiver ?start=${escapeHtml(key)}, atualiza automaticamente.</span>
        </div>

        <div class="field">
          <label>Pasta Router</label>
          <select id="insp-folder">
            <option value="">Sem pasta (Solto)</option>
            ${folders.map(f => `<option value="${escapeHtml(f)}" ${f === folder ? "selected" : ""}>${escapeHtml(f)}</option>`).join("")}
          </select>
        </div>

        <div class="field">
          <label>URL de Destino Telegram (aceita {nome})</label>
          <input id="insp-dest" class="mono" value="${escapeHtml(dest)}">
          <span class="field-hint" id="insp-dest-preview">Final: ${escapeHtml(dest)}</span>
        </div>

        <div class="btn-row">
          <button type="button" class="btn-primary" id="insp-save-profile" style="flex:1">Aplicar alterações</button>
          <a class="btn-secondary" href="${escapeHtml(dest)}" target="_blank" rel="noreferrer">Testar ↗</a>
        </div>

        <div class="divider"></div>
        <button type="button" class="btn-danger" id="insp-delete-profile">🗑 Remover link permanentemente</button>
      `;

      $("#insp-copy-pub").onclick = () => copyText(publicUrl(key), "Link fixo copiado!");
      $("#insp-copy-short").onclick = () => copyText(shortUrl(key), "Link curto direto copiado!");
      $("#insp-dest").oninput = () => {
        const slugNow = $("#insp-slug").value.trim() || key;
        $("#insp-dest-preview").textContent = `Final: ${expandTemplate($("#insp-dest").value, slugNow)}`;
      };
      $("#insp-save-profile").onclick = () => {
        const newKey = $("#insp-slug").value.trim();
        const newFolder = $("#insp-folder").value;
        const rawDest = $("#insp-dest").value.trim();
        if (!isValidName(newKey)) return toast("Nome inválido ou reservado.", "err");
        if (newKey !== key && Object.keys(app.config.destinos).some(k => k.toLowerCase() === newKey.toLowerCase())) {
          return toast("Já existe um link com esse nome.", "err");
        }
        let nextDest = expandTemplate(rawDest, newKey);
        if (newKey !== key) {
          try {
            const parsed = new URL(nextDest);
            if (parsed.searchParams.get("start") === key) {
              parsed.searchParams.set("start", newKey);
              nextDest = parsed.toString();
            }
          } catch {}
        }
        if (!isValidTg(nextDest)) return toast("Use um link completo https://t.me/...", "err");

        mutateConfig(`Perfil @${newKey} atualizado`, cfg => {
          delete cfg.destinos[key];
          cfg.destinos[newKey] = nextDest;
          for (const f of Object.keys(cfg.grupos)) {
            cfg.grupos[f] = cfg.grupos[f].filter(k => k !== key);
          }
          if (newFolder) {
            (cfg.grupos[newFolder] ||= []).push(newKey);
          }
        });
        app.selectedNodeId = `profile:${newKey}`;
        renderInspector();
      };
      $("#insp-delete-profile").onclick = () => {
        if (!confirm(`Remover o link @${key}?`)) return;
        mutateConfig(`@${key} removido`, cfg => {
          delete cfg.destinos[key];
          for (const f of Object.keys(cfg.grupos)) {
            cfg.grupos[f] = cfg.grupos[f].filter(k => k !== key);
          }
        });
        selectNode(null);
      };
    } else if (node.type === "folder") {
      const f = node.folder;
      const members = (app.config.grupos[f] || []).filter(k => hasOwn(app.config.destinos, k));
      const tpl = app.config.meta?.folderTemplates?.[f] || "https://t.me/Islandclub_bot?start={nome}";
      const fToday = members.reduce((s, k) => s + (app.stats.today?.[k] || 0), 0);
      const f7d = members.reduce((s, k) => s + (app.stats.d7?.[k] || 0), 0);
      const f30d = members.reduce((s, k) => s + (app.stats.d30?.[k] || 0), 0);

      $("#insp-badge").textContent = "PASTA ROUTER";
      $("#insp-title").textContent = `📁 ${f}`;
      body.innerHTML = `
        <div class="insp-stats-grid">
          <div class="insp-stat-box"><span class="lbl">HOJE</span><span class="val accent-lime">${fmtNum(fToday)}</span></div>
          <div class="insp-stat-box"><span class="lbl">7 DIAS</span><span class="val accent-cyan">${fmtNum(f7d)}</span></div>
          <div class="insp-stat-box"><span class="lbl">30 DIAS</span><span class="val">${fmtNum(f30d)}</span></div>
        </div>

        <div class="field">
          <label>Trocar destino de TODOS os ${members.length} links da pasta</label>
          <input id="insp-folder-tpl" class="mono" value="${escapeHtml(tpl)}">
          <span class="field-hint">Use <code>{nome}</code> para injetar o nome de cada perfil automaticamente.</span>
        </div>
        <button type="button" class="btn-primary" id="insp-apply-folder-dest">⚡ Aplicar destino na pasta ${escapeHtml(f)}</button>

        <div class="divider"></div>

        <div class="field">
          <label>Adicionar perfis em lote (1 por linha)</label>
          <textarea id="insp-batch-names" class="mono" rows="4" placeholder="novoperfil1&#10;novoperfil2&#10;novoperfil3"></textarea>
        </div>
        <button type="button" class="btn-secondary" id="insp-add-batch">＋ Adicionar à pasta ${escapeHtml(f)}</button>

        <div class="divider"></div>
        <div class="btn-row">
          <button type="button" class="btn-secondary" id="insp-copy-folder-links" style="flex:1">📋 Copiar ${members.length} links</button>
          <button type="button" class="btn-danger" id="insp-del-folder">🗑 Excluir pasta</button>
        </div>
      `;

      $("#insp-apply-folder-dest").onclick = () => {
        const nextTpl = $("#insp-folder-tpl").value.trim();
        for (const k of members) {
          if (!isValidTg(expandTemplate(nextTpl, k))) {
            return toast(`Destino inválido para ${k}. Use https://t.me/...`, "err");
          }
        }
        mutateConfig(`Destino aplicado nos ${members.length} links de ${f}`, cfg => {
          for (const k of members) cfg.destinos[k] = expandTemplate(nextTpl, k);
          cfg.meta ||= { globalTemplate: null, folderTemplates: {} };
          cfg.meta.folderTemplates[f] = nextTpl;
        });
      };

      $("#insp-add-batch").onclick = () => {
        const raw = $("#insp-batch-names").value.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
        const tplNow = $("#insp-folder-tpl").value.trim();
        if (!raw.length) return toast("Digite pelo menos um nome de perfil.", "err");
        let added = 0;
        const skipped = [];
        mutateConfig("", cfg => {
          for (const k of raw) {
            if (!isValidName(k) || Object.keys(cfg.destinos).some(x => x.toLowerCase() === k.toLowerCase())) {
              skipped.push(k);
              continue;
            }
            const resolved = expandTemplate(tplNow, k);
            if (!isValidTg(resolved)) {
              skipped.push(k);
              continue;
            }
            cfg.destinos[k] = resolved;
            (cfg.grupos[f] ||= []).push(k);
            added++;
          }
        });
        toast(`＋ ${added} perfil(is) criados em ${f}${skipped.length ? ` (${skipped.length} ignorados)` : ""}`, "ok");
      };

      $("#insp-copy-folder-links").onclick = () => {
        const txt = members.map(k => `${k}\n${publicUrl(k)}`).join("\n\n");
        copyText(txt, `${members.length} links da pasta ${f} copiados!`);
      };

      $("#insp-del-folder").onclick = () => {
        if (!confirm(`Excluir a pasta "${f}"? Os ${members.length} links continuarão ativos como Links Soltos.`)) return;
        mutateConfig(`Pasta ${f} removida (links preservados como soltos)`, cfg => {
          delete cfg.grupos[f];
          if (cfg.meta?.folderTemplates) delete cfg.meta.folderTemplates[f];
        });
        app.folderFilter = "all";
        selectNode(null);
      };
    } else if (node.type === "dest") {
      const probe = node.probeUrl;
      const keys = node.keys;
      const isBot = isBotTarget(probe);
      const defaultTpl = templateForDestination(probe, isBot);
      const health = app.healthMap.get(probe);

      $("#insp-badge").textContent = "DESTINO TELEGRAM";
      $("#insp-title").textContent = formatDestLabel(probe);
      body.innerHTML = `
        <div class="field">
          <label>Endpoint Base</label>
          <div class="copy-box">
            <code>${escapeHtml(probe)}</code>
            <a class="mini-copy-btn" href="${escapeHtml(probe)}" target="_blank" rel="noreferrer">abrir ↗</a>
          </div>
        </div>

        <div class="insp-stats-grid">
          <div class="insp-stat-box"><span class="lbl">LINKS</span><span class="val">${keys.length}</span></div>
          <div class="insp-stat-box"><span class="lbl">HOJE</span><span class="val accent-lime">${fmtNum(keys.reduce((s, k) => s + (app.stats.today?.[k] || 0), 0))}</span></div>
          <div class="insp-stat-box"><span class="lbl">STATUS</span><span class="val" style="font-size:12px;margin-top:6px">${health ? escapeHtml(health.status) : "—"}</span></div>
        </div>

        <div class="divider"></div>

        <div class="field">
          <label>Migrar TODOS os ${keys.length} links deste destino para outro bot/canal</label>
          <input id="insp-migrate-dest" class="mono" value="${escapeHtml(defaultTpl)}">
          <span class="field-hint">Ex.: <code>https://t.me/NovoBot?start={nome}</code> ou convite <code>https://t.me/+...</code></span>
        </div>

        <div class="btn-row">
          <button type="button" class="btn-primary" id="insp-migrate-btn" style="flex:1">⚡ Migrar ${keys.length} links</button>
          <button type="button" class="btn-secondary" id="insp-check-health">🩺 Saúde</button>
        </div>
      `;

      $("#insp-check-health").onclick = runHealthCheck;
      $("#insp-migrate-btn").onclick = () => {
        const nextTpl = $("#insp-migrate-dest").value.trim();
        const sampleCheck = keys.length ? expandTemplate(nextTpl, keys[0]) : expandTemplate(nextTpl, "teste");
        if (!isValidTg(sampleCheck)) return toast("URL inválida. Use https://t.me/...", "err");
        mutateConfig(`${keys.length} link(s) migrados para ${formatDestLabel(canonicalTargetUrl(sampleCheck))}`, cfg => {
          for (const k of keys) {
            cfg.destinos[k] = expandTemplate(nextTpl, k);
          }
          if (cfg.meta) {
            for (const f of Object.keys(cfg.meta.folderTemplates || {})) {
              if (canonicalTargetUrl(cfg.meta.folderTemplates[f]) === probe) {
                cfg.meta.folderTemplates[f] = nextTpl;
              }
            }
          }
        });
        app.selectedNodeId = `dest:${canonicalTargetUrl(sampleCheck)}`;
        renderInspector();
      };
    }
  }

  // --- VIEW 2: TABLE & BATCH ---
  function renderTableView() {
    const folderSel = $("#table-folder-filter");
    const prevFolder = folderSel.value || "all";
    const folders = Object.keys(app.config.grupos || {}).sort();
    folderSel.innerHTML =
      `<option value="all">Todas as pastas</option>` +
      folders.map(f => `<option value="${escapeHtml(f)}">📁 ${escapeHtml(f)}</option>`).join("") +
      `<option value="__loose__">Links soltos</option>`;
    folderSel.value = prevFolder;

    const query = ($("#table-search").value || "").trim().toLowerCase();
    const sortBy = $("#table-sort").value || "clicks7d";

    let rows = Object.entries(app.config.destinos || {}).map(([key, dest]) => ({
      key,
      dest,
      folder: getFolderOf(key),
      today: app.stats.today?.[key] || 0,
      d7: app.stats.d7?.[key] || 0,
      d30: app.stats.d30?.[key] || 0
    }));

    if (folderSel.value === "__loose__") rows = rows.filter(r => !r.folder);
    else if (folderSel.value !== "all") rows = rows.filter(r => r.folder === folderSel.value);

    if (query) {
      rows = rows.filter(
        r =>
          r.key.toLowerCase().includes(query) ||
          r.dest.toLowerCase().includes(query) ||
          (r.folder || "solto").toLowerCase().includes(query)
      );
    }

    rows.sort((a, b) => {
      if (sortBy === "clicksToday") return b.today - a.today || a.key.localeCompare(b.key);
      if (sortBy === "clicks30d") return b.d30 - a.d30 || a.key.localeCompare(b.key);
      if (sortBy === "name") return a.key.localeCompare(b.key);
      return b.d7 - a.d7 || b.today - a.today || a.key.localeCompare(b.key);
    });

    // Prune invalid selections
    for (const k of [...app.selectedTableKeys]) {
      if (!hasOwn(app.config.destinos, k)) app.selectedTableKeys.delete(k);
    }

    const tbody = $("#table-body");
    tbody.innerHTML = rows
      .map(
        r => `
      <tr>
        <td class="col-check"><input type="checkbox" class="row-check" data-key="${escapeHtml(r.key)}" ${app.selectedTableKeys.has(r.key) ? "checked" : ""}></td>
        <td class="slug-cell">@${escapeHtml(r.key)}</td>
        <td><span class="tag-folder ${r.folder ? "" : "loose"}">${r.folder ? escapeHtml(r.folder) : "solto"}</span></td>
        <td class="dest-cell" title="${escapeHtml(r.dest)}">${escapeHtml(r.dest)}</td>
        <td class="num accent-lime">${fmtNum(r.today)}</td>
        <td class="num accent-cyan">${fmtNum(r.d7)}</td>
        <td class="num">${fmtNum(r.d30)}</td>
        <td class="col-act">
          <button type="button" class="mini-copy-btn" data-act="pub" data-key="${escapeHtml(r.key)}">GitHub</button>
          <button type="button" class="mini-copy-btn" data-act="short" data-key="${escapeHtml(r.key)}">Curto</button>
          <button type="button" class="mini-copy-btn" data-act="edit" data-key="${escapeHtml(r.key)}">Editar</button>
        </td>
      </tr>`
      )
      .join("");

    tbody.querySelectorAll(".row-check").forEach(cb => {
      cb.addEventListener("change", () => {
        if (cb.checked) app.selectedTableKeys.add(cb.dataset.key);
        else app.selectedTableKeys.delete(cb.dataset.key);
        updateBatchBar();
      });
    });
    tbody.querySelectorAll("button[data-act]").forEach(btn => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.key;
        if (btn.dataset.act === "pub") copyText(publicUrl(k), `Link GitHub de @${k} copiado!`);
        else if (btn.dataset.act === "short") copyText(shortUrl(k), `Link curto de @${k} copiado!`);
        else if (btn.dataset.act === "edit") {
          switchView("canvas");
          app.folderFilter = "all";
          renderFolderFilters();
          buildGraph();
          renderCanvasNodes();
          selectNode(`profile:${k}`);
          focusNode(`profile:${k}`);
        }
      });
    });

    updateBatchBar();
  }

  function updateBatchBar() {
    const count = app.selectedTableKeys.size;
    $("#batch-bar").hidden = count === 0;
    $("#batch-count").textContent = `${count} selecionado(s)`;
  }

  // --- VIEW 3: TELEMETRY ---
  function renderTelemetryView() {
    const keys = Object.keys(app.config.destinos || {});
    const sum = map => keys.reduce((s, k) => s + (map?.[k] || 0), 0);
    const tToday = sum(app.stats.today);
    const tYest = sum(app.stats.yesterday);
    const t7 = sum(app.stats.d7);
    const t30 = sum(app.stats.d30);
    const zeroKeys = keys.filter(k => !(app.stats.d7?.[k] || 0));

    $("#tele-kpis").innerHTML = `
      <div class="tele-kpi-card">
        <div class="k-lbl">ACESSOS HOJE</div>
        <div class="k-val accent-lime">${fmtNum(tToday)}</div>
        <div class="k-sub">${escapeHtml(fmtDelta(tToday, tYest))} vs ontem (${fmtNum(tYest)})</div>
      </div>
      <div class="tele-kpi-card">
        <div class="k-lbl">ÚLTIMOS 7 DIAS</div>
        <div class="k-val accent-cyan">${fmtNum(t7)}</div>
        <div class="k-sub">Média ${fmtNum(Math.round(t7 / 7))}/dia</div>
      </div>
      <div class="tele-kpi-card">
        <div class="k-lbl">ÚLTIMOS 30 DIAS</div>
        <div class="k-val">${fmtNum(t30)}</div>
        <div class="k-sub">${keys.length} links ativos</div>
      </div>
      <div class="tele-kpi-card">
        <div class="k-lbl">SAÚDE DE TRÁFEGO (7D)</div>
        <div class="k-val ${zeroKeys.length ? "accent-amber" : "accent-lime"}">${keys.length - zeroKeys.length}/${keys.length}</div>
        <div class="k-sub">${zeroKeys.length} sem acessos em 7 dias</div>
      </div>
    `;

    // 14-day SVG chart
    const series = app.stats.dailySeries || [];
    const maxVal = Math.max(1, ...series.map(d => d.clicks));
    $("#chart-peak-badge").textContent = `Pico: ${fmtNum(Math.max(0, ...series.map(d => d.clicks)))} cliques/dia`;
    const W = 680, H = 210, padL = 36, padR = 16, padT = 18, padB = 30;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const stepX = series.length > 1 ? plotW / (series.length - 1) : plotW;

    const pts = series.map((d, i) => ({
      x: padL + i * stepX,
      y: padT + plotH - (d.clicks / maxVal) * plotH,
      ...d
    }));

    const lineD = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
    const areaD = pts.length
      ? `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : "";

    $("#daily-chart").innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <defs>
          <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.34"/>
            <stop offset="100%" stop-color="#22d3ee" stop-opacity="0"/>
          </linearGradient>
        </defs>
        ${[0, 0.5, 1].map(frac => {
          const y = padT + plotH * (1 - frac);
          return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#212938" stroke-dasharray="3 4"/>
                  <text x="${padL - 6}" y="${y + 4}" text-anchor="end" fill="#556075" font-size="10" font-family="JetBrains Mono">${Math.round(maxVal * frac)}</text>`;
        }).join("")}
        ${areaD ? `<path d="${areaD}" fill="url(#areaGrad)"/>` : ""}
        ${lineD ? `<path d="${lineD}" fill="none" stroke="#22d3ee" stroke-width="2.5" stroke-linejoin="round"/>` : ""}
        ${pts.map(p => `
          <g>
            <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.8" fill="#a3e635" stroke="#080a0f" stroke-width="1.5">
              <title>${p.date}: ${fmtNum(p.clicks)} acessos</title>
            </circle>
            <text x="${p.x.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#8b97ab" font-size="10" font-family="JetBrains Mono">${p.date}</text>
          </g>
        `).join("")}
      </svg>
    `;

    // Folder breakdown
    const buckets = Object.entries(app.config.grupos || {}).map(([f, members]) => {
      const valid = members.filter(k => hasOwn(app.config.destinos, k));
      return {
        name: f,
        count: valid.length,
        today: valid.reduce((s, k) => s + (app.stats.today?.[k] || 0), 0),
        d7: valid.reduce((s, k) => s + (app.stats.d7?.[k] || 0), 0)
      };
    });
    const loose = getLooseKeys();
    if (loose.length) {
      buckets.push({
        name: "Soltos",
        count: loose.length,
        today: loose.reduce((s, k) => s + (app.stats.today?.[k] || 0), 0),
        d7: loose.reduce((s, k) => s + (app.stats.d7?.[k] || 0), 0)
      });
    }
    const maxFolder7d = Math.max(1, ...buckets.map(b => b.d7));
    $("#folder-breakdown").innerHTML = buckets
      .sort((a, b) => b.d7 - a.d7)
      .map(
        b => `
      <div class="bar-row">
        <div class="bar-row-top">
          <strong>📁 ${escapeHtml(b.name)} <span style="color:var(--muted);font-weight:400">(${b.count})</span></strong>
          <span style="font-family:var(--font-mono)"><span class="accent-lime">${fmtNum(b.today)}</span> hoje · <span class="accent-cyan">${fmtNum(b.d7)}</span> 7d</span>
        </div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.max(4, Math.round((b.d7 / maxFolder7d) * 100))}%"></div></div>
      </div>`
      )
      .join("");

    // Top ranking
    const rMap = app.stats[app.rankPeriod] || {};
    const top = keys
      .map(k => ({ key: k, clicks: rMap[k] || 0 }))
      .sort((a, b) => b.clicks - a.clicks || a.key.localeCompare(b.key))
      .slice(0, 12);

    $("#top-ranking").innerHTML = top
      .map((item, idx) => {
        const medal = idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `${idx + 1}.`;
        return `
        <div class="rank-item" data-jump="${escapeHtml(item.key)}">
          <span class="rank-pos">${medal}</span>
          <span class="rank-name">@${escapeHtml(item.key)}</span>
          <span class="rank-val">${fmtNum(item.clicks)}</span>
        </div>`;
      })
      .join("");

    $("#top-ranking").querySelectorAll(".rank-item").forEach(el => {
      el.onclick = () => jumpToProfile(el.dataset.jump);
    });

    // Zero-click audit
    $("#zero-count-badge").textContent = `${zeroKeys.length} link(s)`;
    $("#zero-list").innerHTML = zeroKeys.length
      ? `<div class="zero-chip-wrap">${zeroKeys.map(k => `<button type="button" class="zero-chip" data-jump="${escapeHtml(k)}">@${escapeHtml(k)}</button>`).join("")}</div>`
      : `<p class="tele-sub" style="color:var(--lime)">✅ Todos os links tiveram tráfego nos últimos 7 dias!</p>`;
    $("#zero-list").querySelectorAll(".zero-chip").forEach(el => {
      el.onclick = () => jumpToProfile(el.dataset.jump);
    });
  }

  function jumpToProfile(key) {
    switchView("canvas");
    app.folderFilter = "all";
    renderFolderFilters();
    buildGraph();
    renderCanvasNodes();
    selectNode(`profile:${key}`);
    focusNode(`profile:${key}`);
  }

  function focusNode(nodeId) {
    const pos = app.nodePositions.get(nodeId);
    const size = app.nodeSizes.get(nodeId) || { w: 250, h: 80 };
    if (!pos) return;
    const rect = $("#canvas-viewport").getBoundingClientRect();
    app.zoom = Math.max(0.85, Math.min(1.05, app.zoom));
    app.pan.x = Math.round(rect.width / 2 - (pos.x + size.w / 2) * app.zoom);
    app.pan.y = Math.round(rect.height / 2 - (pos.y + size.h / 2) * app.zoom);
    applyTransform();
  }

  // --- MODALS ---
  function openModal(title, html, onMount) {
    $("#modal-title").textContent = title;
    $("#modal-body").innerHTML = html;
    $("#modal-backdrop").hidden = false;
    if (onMount) onMount($("#modal-body"));
  }

  function closeModal() {
    $("#modal-backdrop").hidden = true;
  }

  function openNewProfileModal() {
    const folders = Object.keys(app.config.grupos || {}).sort();
    const defaultTpl = app.config.meta?.globalTemplate || "https://t.me/Islandclub_bot?start={nome}";
    openModal(
      "Novo Perfil X",
      `
      <div class="field">
        <label>Nome do Perfil / Slug</label>
        <input id="m-slug" class="mono" placeholder="ex.: sinfuldolls" autofocus>
      </div>
      <div class="field">
        <label>Pasta Router</label>
        <select id="m-folder">
          <option value="">Sem pasta (Solto)</option>
          ${folders.map(f => `<option value="${escapeHtml(f)}" ${f === "Trans" ? "selected" : ""}>📁 ${escapeHtml(f)}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <label>Destino Telegram (aceita {nome})</label>
        <input id="m-dest" class="mono" value="${escapeHtml(defaultTpl)}">
      </div>
      <div class="btn-row">
        <button type="button" class="btn-primary" id="m-submit" style="flex:1">Criar nó no Canvas</button>
      </div>
      `,
      body => {
        body.querySelector("#m-submit").onclick = () => {
          const key = body.querySelector("#m-slug").value.trim();
          const folder = body.querySelector("#m-folder").value;
          const dest = expandTemplate(body.querySelector("#m-dest").value, key);
          if (!isValidName(key)) return toast("Nome inválido ou reservado.", "err");
          if (Object.keys(app.config.destinos).some(k => k.toLowerCase() === key.toLowerCase())) {
            return toast("Esse nome já existe.", "err");
          }
          if (!isValidTg(dest)) return toast("Destino inválido. Use https://t.me/...", "err");
          mutateConfig(`@${key} criado no canvas`, cfg => {
            cfg.destinos[key] = dest;
            if (folder) (cfg.grupos[folder] ||= []).push(key);
          });
          closeModal();
          selectNode(`profile:${key}`);
        };
      }
    );
  }

  function openBatchCreateModal() {
    const folders = Object.keys(app.config.grupos || {}).sort();
    const defaultTpl = app.config.meta?.globalTemplate || "https://t.me/Islandclub_bot?start={nome}";
    openModal(
      "Criar Perfis em Lote",
      `
      <div class="field">
        <label>Pasta de destino</label>
        <select id="m-bfolder">
          <option value="">Sem pasta (Soltos)</option>
          ${folders.map(f => `<option value="${escapeHtml(f)}" ${f === "Trans" ? "selected" : ""}>📁 ${escapeHtml(f)}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <label>Template de destino ({nome} vira o nome de cada perfil)</label>
        <input id="m-btpl" class="mono" value="${escapeHtml(defaultTpl)}">
      </div>
      <div class="field">
        <label>Perfis (1 por linha ou separados por espaço)</label>
        <textarea id="m-bnames" class="mono" rows="5" placeholder="perfil_um&#10;perfil_dois&#10;perfil_tres"></textarea>
      </div>
      <button type="button" class="btn-primary" id="m-bsubmit">Criar lote</button>
      `,
      body => {
        body.querySelector("#m-bsubmit").onclick = () => {
          const folder = body.querySelector("#m-bfolder").value;
          const tpl = body.querySelector("#m-btpl").value.trim();
          const list = body.querySelector("#m-bnames").value.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
          if (!list.length) return toast("Informe pelo menos um nome.", "err");
          let created = 0;
          mutateConfig("", cfg => {
            for (const key of list) {
              if (!isValidName(key) || Object.keys(cfg.destinos).some(k => k.toLowerCase() === key.toLowerCase())) continue;
              const dest = expandTemplate(tpl, key);
              if (!isValidTg(dest)) continue;
              cfg.destinos[key] = dest;
              if (folder) (cfg.grupos[folder] ||= []).push(key);
              created++;
            }
          });
          closeModal();
          toast(`＋ ${created} link(s) criados!`, "ok");
        };
      }
    );
  }

  function openNewFolderModal() {
    const defaultTpl = app.config.meta?.globalTemplate || "https://t.me/Islandclub_bot?start={nome}";
    openModal(
      "Nova Pasta Router",
      `
      <div class="field">
        <label>Nome da Pasta</label>
        <input id="m-fname" class="mono" placeholder="ex.: VIP ou Novas" autofocus>
      </div>
      <div class="field">
        <label>Template padrão da pasta</label>
        <input id="m-ftpl" class="mono" value="${escapeHtml(defaultTpl)}">
      </div>
      <button type="button" class="btn-primary" id="m-fsubmit">Criar Pasta Router</button>
      `,
      body => {
        body.querySelector("#m-fsubmit").onclick = () => {
          const name = body.querySelector("#m-fname").value.trim();
          const tpl = body.querySelector("#m-ftpl").value.trim();
          if (!isValidName(name)) return toast("Nome de pasta inválido.", "err");
          if (Object.keys(app.config.grupos).some(f => f.toLowerCase() === name.toLowerCase())) {
            return toast("Essa pasta já existe.", "err");
          }
          mutateConfig(`Pasta Router "${name}" criada`, cfg => {
            cfg.grupos[name] = [];
            cfg.meta ||= { globalTemplate: null, folderTemplates: {} };
            if (tpl) cfg.meta.folderTemplates[name] = tpl;
          });
          closeModal();
        };
      }
    );
  }

  function openNewDestModal() {
    openModal(
      "Novo Destino Telegram no Canvas",
      `
      <div class="field">
        <label>URL do Bot, Canal ou Convite</label>
        <input id="m-durl" class="mono" placeholder="https://t.me/OutroBot ou https://t.me/+Convite" autofocus>
        <span class="field-hint">O nó aparecerá na coluna direita. Depois basta arrastar cabos de perfis ou pastas até ele!</span>
      </div>
      <button type="button" class="btn-primary" id="m-dsubmit">Adicionar nó de Destino</button>
      `,
      body => {
        body.querySelector("#m-dsubmit").onclick = () => {
          const url = body.querySelector("#m-durl").value.trim();
          if (!isValidTg(url)) return toast("Use uma URL válida https://t.me/...", "err");
          const probe = canonicalTargetUrl(url);
          if (!app.customDestinations.includes(probe)) app.customDestinations.push(probe);
          closeModal();
          buildGraph();
          renderCanvasNodes();
          renderCables();
          drawMinimap();
          selectNode(`dest:${probe}`);
          toast(`Destino ${formatDestLabel(probe)} adicionado ao canvas!`, "ok");
        };
      }
    );
  }

  function openBulkAllModal() {
    const count = Object.keys(app.config.destinos || {}).length;
    const defaultTpl = app.config.meta?.globalTemplate || "https://t.me/Islandclub_bot?start={nome}";
    openModal(
      `Trocar Destino de Todos os ${count} Links`,
      `
      <div class="field">
        <label>Novo destino / template (suporta {nome})</label>
        <input id="m-alldest" class="mono" value="${escapeHtml(defaultTpl)}" autofocus>
        <span class="field-hint">Exemplo: <code>https://t.me/Islandclub_bot?start={nome}</code> atualiza todos os perfis mantendo o nome individual em <code>start=</code>.</span>
      </div>
      <button type="button" class="btn-primary" id="m-allsubmit">⚡ Aplicar em todos os ${count} links</button>
      `,
      body => {
        body.querySelector("#m-allsubmit").onclick = () => {
          const tpl = body.querySelector("#m-alldest").value.trim();
          const keys = Object.keys(app.config.destinos);
          for (const k of keys) {
            if (!isValidTg(expandTemplate(tpl, k))) return toast(`URL inválida para ${k}.`, "err");
          }
          mutateConfig(`Todos os ${keys.length} links atualizados!`, cfg => {
            for (const k of keys) cfg.destinos[k] = expandTemplate(tpl, k);
            cfg.meta ||= { globalTemplate: null, folderTemplates: {} };
            cfg.meta.globalTemplate = tpl;
            for (const f of Object.keys(cfg.grupos)) cfg.meta.folderTemplates[f] = tpl;
          });
          closeModal();
        };
      }
    );
  }

  function openConnectionModal() {
    openModal(
      "Conexão Cloudflare & Exportação (Web / Gratuito)",
      `
      <div class="field">
        <label>URL do Worker Cloudflare</label>
        <input id="c-url" class="mono" value="${escapeHtml(app.conn.workerUrl || "https://telelink-bot.ghostlab.cfd")}" placeholder="https://seu-worker.workers.dev">
      </div>
      <div class="field">
        <label>Admin API Token (Bearer)</label>
        <input id="c-tok" type="password" class="mono" value="${escapeHtml(app.conn.adminToken)}" placeholder="Cole o ADMIN_API_TOKEN do seu Worker">
        <span class="field-hint">Salvo apenas localmente no seu navegador (nunca sobe para o GitHub).</span>
      </div>
      <div class="btn-row">
        <button type="button" class="btn-primary" id="c-connect" style="flex:1">⚡ Conectar Ao Vivo</button>
        <button type="button" class="btn-secondary" id="c-offline">Usar Modo Gratuito</button>
      </div>
      <div class="divider"></div>
      <div class="field">
        <label>Exportar / Importar (para backup ou compartilhar)</label>
        <div class="btn-row">
          <button type="button" class="btn-secondary" id="c-exp-json">⬇ Baixar config.json</button>
          <button type="button" class="btn-secondary" id="c-exp-bios">📋 Copiar links das bios</button>
          <button type="button" class="btn-secondary" id="c-imp-json">⬆ Importar config.json</button>
        </div>
        <input id="c-file" type="file" accept="application/json" hidden>
      </div>
      `,
      body => {
        body.querySelector("#c-connect").onclick = async () => {
          saveConn({
            workerUrl: body.querySelector("#c-url").value,
            adminToken: body.querySelector("#c-tok").value
          });
          const ok = await syncFromWorker(false);
          if (ok) closeModal();
        };
        body.querySelector("#c-offline").onclick = () => {
          saveConn({ workerUrl: "", adminToken: "" });
          loadOfflineMode();
          closeModal();
          toast("Modo local gratuito ativado", "ok");
        };
        body.querySelector("#c-exp-json").onclick = () => {
          const out = JSON.stringify({
            destinos: app.config.destinos,
            grupos: app.config.grupos,
            enviarOrigemAoBot: false
          }, null, 2);
          const blob = new Blob([out + "\n"], { type: "application/json" });
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = "config.json";
          a.click();
          toast("config.json baixado!", "ok");
        };
        body.querySelector("#c-exp-bios").onclick = () => {
          const txt = Object.keys(app.config.destinos)
            .map(k => `${k}\nFixo: ${publicUrl(k)}\nCurto: ${shortUrl(k)}`)
            .join("\n\n");
          copyText(txt, "Lista de links copiada!");
        };
        const fileInput = body.querySelector("#c-file");
        body.querySelector("#c-imp-json").onclick = () => fileInput.click();
        fileInput.onchange = async () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          try {
            const parsed = JSON.parse(await file.text());
            if (!parsed || typeof parsed.destinos !== "object") throw new Error("Formato inválido");
            mutateConfig("config.json importado para o canvas", cfg => {
              cfg.destinos = parsed.destinos;
              cfg.grupos = parsed.grupos || {};
            });
            closeModal();
          } catch (e) {
            toast(`Falha ao importar JSON: ${e.message}`, "err");
          }
        };
      }
    );
  }

  // --- COMMAND PALETTE (Ctrl+K) ---
  function openCmdPalette() {
    $("#cmd-backdrop").hidden = false;
    const input = $("#cmd-input");
    input.value = "";
    renderCmdResults("");
    setTimeout(() => input.focus(), 10);
  }

  function closeCmdPalette() {
    $("#cmd-backdrop").hidden = true;
  }

  function renderCmdResults(q) {
    const query = q.trim().toLowerCase();
    const items = [
      { title: "＋ Novo Perfil X", sub: "Adicionar link ao canvas", run: openNewProfileModal },
      { title: "▤ Criar Perfis em Lote", sub: "Colar vários nomes de uma vez", run: openBatchCreateModal },
      { title: "⚡ Trocar Destino de Todos ({nome})", sub: "Atualizar todos os links", run: openBulkAllModal },
      { title: "🩺 Checar Saúde dos Destinos", sub: "Testar bots/convites no Telegram", run: runHealthCheck },
      { title: "⚡ Publicar na Cloudflare", sub: "Salvar alterações no KV ao vivo", run: publishToCloudflare },
      { title: "⊞ Auto-Organizar Canvas", sub: "Realinhar todos os nós", run: autoLayout },
      { title: "⚙ Conexão & Exportação", sub: "Worker URL, Token ou config.json", run: openConnectionModal }
    ];

    for (const f of Object.keys(app.config.grupos || {})) {
      items.push({
        title: `📁 Pasta ${f}`,
        sub: `${(app.config.grupos[f] || []).length} links · abrir inspetor`,
        run: () => {
          switchView("canvas");
          selectNode(`folder:${f}`);
          focusNode(`folder:${f}`);
        }
      });
    }
    for (const [k, d] of Object.entries(app.config.destinos || {})) {
      items.push({
        title: `@${k}`,
        sub: d,
        run: () => jumpToProfile(k)
      });
    }

    const filtered = query
      ? items.filter(i => i.title.toLowerCase().includes(query) || i.sub.toLowerCase().includes(query))
      : items.slice(0, 14);

    const wrap = $("#cmd-results");
    wrap.innerHTML = filtered
      .slice(0, 16)
      .map(
        (it, idx) =>
          `<button type="button" class="cmd-item ${idx === 0 ? "selected" : ""}" data-idx="${idx}">
            <span>${escapeHtml(it.title)}</span>
            <span class="cmd-item-sub">${escapeHtml(it.sub)}</span>
          </button>`
      )
      .join("");

    wrap.querySelectorAll(".cmd-item").forEach((btn, idx) => {
      btn.onclick = () => {
        closeCmdPalette();
        filtered[idx].run();
      };
    });
  }

  // --- VIEW SWITCHER ---
  function switchView(view) {
    app.activeView = view;
    $$(".view-tab").forEach(btn => {
      const active = btn.dataset.view === view;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    $$(".stage-view").forEach(sec => sec.classList.remove("active"));
    $(`#view-${view}`).classList.add("active");
    if (view === "canvas") {
      setTimeout(() => { renderCables(); drawMinimap(); }, 20);
    }
  }

  // --- WIRE UP EVENTS ---
  function bindEvents() {
    $$(".view-tab").forEach(btn => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    $("#btn-connection").onclick = openConnectionModal;
    $("#btn-cmd").onclick = openCmdPalette;
    $("#btn-undo").onclick = undo;
    $("#btn-redo").onclick = redo;
    $("#btn-refresh").onclick = () => syncFromWorker(false);
    $("#btn-publish").onclick = publishToCloudflare;
    $("#insp-close").onclick = () => selectNode(null);

    $("#act-new-profile").onclick = openNewProfileModal;
    $("#act-batch-profiles").onclick = openBatchCreateModal;
    $("#act-new-folder").onclick = openNewFolderModal;
    $("#act-new-dest").onclick = openNewDestModal;
    $("#act-bulk-all").onclick = openBulkAllModal;
    $("#act-health").onclick = runHealthCheck;
    $("#act-layout").onclick = autoLayout;
    $("#act-flow-toggle").onclick = e => {
      app.flowEnabled = !app.flowEnabled;
      e.currentTarget.classList.toggle("active-toggle", app.flowEnabled);
    };

    // Canvas pan & zoom
    const vp = $("#canvas-viewport");
    vp.addEventListener("pointerdown", e => {
      if (e.button !== 0 && e.button !== 1) return;
      if (e.target.closest(".wf-node")) return;
      vp.classList.add("panning");
      const startX = e.clientX;
      const startY = e.clientY;
      const origX = app.pan.x;
      const origY = app.pan.y;
      let moved = false;

      function onMove(ev) {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
        app.pan.x = origX + dx;
        app.pan.y = origY + dy;
        applyTransform();
      }
      function onUp() {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        vp.classList.remove("panning");
        if (!moved) selectNode(null);
      }
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    vp.addEventListener("wheel", e => {
      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.1 : 0.91;
      const nextZoom = Math.max(0.18, Math.min(1.85, app.zoom * factor));
      app.pan.x = mx - ((mx - app.pan.x) / app.zoom) * nextZoom;
      app.pan.y = my - ((my - app.pan.y) / app.zoom) * nextZoom;
      app.zoom = nextZoom;
      applyTransform();
    }, { passive: false });

    $("#zoom-in").onclick = () => { app.zoom = Math.min(1.85, app.zoom * 1.15); applyTransform(); };
    $("#zoom-out").onclick = () => { app.zoom = Math.max(0.18, app.zoom / 1.15); applyTransform(); };
    $("#zoom-fit").onclick = fitToView;

    // Minimap click-to-pan
    $("#minimap").addEventListener("click", e => {
      const rect = e.target.getBoundingClientRect();
      const rx = (e.clientX - rect.left) / rect.width;
      const ry = (e.clientY - rect.top) / rect.height;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const n of app.graph.nodes) {
        const p = app.nodePositions.get(n.id) || { x: n.x, y: n.y };
        minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x + 280); maxY = Math.max(maxY, p.y + 100);
      }
      const targetX = minX + rx * (maxX - minX);
      const targetY = minY + ry * (maxY - minY);
      const vpRect = vp.getBoundingClientRect();
      app.pan.x = vpRect.width / 2 - targetX * app.zoom;
      app.pan.y = vpRect.height / 2 - targetY * app.zoom;
      applyTransform();
    });

    // Table events
    $("#table-search").oninput = renderTableView;
    $("#table-folder-filter").onchange = renderTableView;
    $("#table-sort").onchange = renderTableView;
    $("#tbl-new-link").onclick = openNewProfileModal;
    $("#tbl-copy-all").onclick = () => {
      const keys = $$("#table-body .row-check").map(c => c.dataset.key);
      copyText(keys.map(k => `${k}\n${publicUrl(k)}`).join("\n\n"), `${keys.length} links copiados!`);
    };
    $("#tbl-check-all").onchange = e => {
      $$("#table-body .row-check").forEach(cb => {
        cb.checked = e.target.checked;
        if (cb.checked) app.selectedTableKeys.add(cb.dataset.key);
        else app.selectedTableKeys.delete(cb.dataset.key);
      });
      updateBatchBar();
    };
    $("#batch-copy").onclick = () => {
      const list = [...app.selectedTableKeys];
      copyText(list.map(k => `${k}\n${publicUrl(k)}`).join("\n\n"), `${list.length} URLs copiadas!`);
    };
    $("#batch-dest").onclick = () => {
      const list = [...app.selectedTableKeys];
      const tpl = prompt(`Novo destino para ${list.length} link(s) (use {nome}):`, app.config.meta?.globalTemplate || "https://t.me/Islandclub_bot?start={nome}");
      if (!tpl) return;
      for (const k of list) {
        if (!isValidTg(expandTemplate(tpl, k))) return toast(`Destino inválido para ${k}.`, "err");
      }
      mutateConfig(`Destino atualizado em ${list.length} link(s)`, cfg => {
        for (const k of list) cfg.destinos[k] = expandTemplate(tpl, k);
      });
    };
    $("#batch-move").onclick = () => {
      const list = [...app.selectedTableKeys];
      const target = prompt(`Mover ${list.length} link(s) para qual pasta? (deixe vazio para Soltos)`, "Trans");
      if (target === null) return;
      const folder = target.trim();
      if (folder && !isValidName(folder)) return toast("Nome de pasta inválido.", "err");
      mutateConfig(`${list.length} link(s) movidos`, cfg => {
        for (const k of list) {
          for (const f of Object.keys(cfg.grupos)) cfg.grupos[f] = cfg.grupos[f].filter(x => x !== k);
          if (folder) (cfg.grupos[folder] ||= []).push(k);
        }
      });
    };
    $("#batch-delete").onclick = () => {
      const list = [...app.selectedTableKeys];
      if (!confirm(`Remover permanentemente ${list.length} link(s)?`)) return;
      mutateConfig(`${list.length} link(s) removidos`, cfg => {
        for (const k of list) {
          delete cfg.destinos[k];
          for (const f of Object.keys(cfg.grupos)) cfg.grupos[f] = cfg.grupos[f].filter(x => x !== k);
        }
      });
      app.selectedTableKeys.clear();
    };

    // Telemetry ranking period tabs
    $("#rank-period-seg").querySelectorAll("button").forEach(btn => {
      btn.onclick = () => {
        app.rankPeriod = btn.dataset.rperiod;
        $("#rank-period-seg").querySelectorAll("button").forEach(b => b.classList.toggle("active", b === btn));
        renderTelemetryView();
      };
    });

    // Modals & Command Palette
    $("#modal-close").onclick = closeModal;
    $("#modal-backdrop").onclick = e => { if (e.target === e.currentTarget) closeModal(); };
    $("#cmd-backdrop").onclick = e => { if (e.target === e.currentTarget) closeCmdPalette(); };
    $("#cmd-input").oninput = e => renderCmdResults(e.target.value);
    $("#cmd-input").onkeydown = e => {
      if (e.key === "Enter") {
        const first = $("#cmd-results .cmd-item");
        if (first) first.click();
      }
    };

    // Global keyboard shortcuts
    window.addEventListener("keydown", e => {
      const inField = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openCmdPalette();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        publishToCloudflare();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !inField) {
        e.preventDefault();
        undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y" && !inField) {
        e.preventDefault();
        redo();
      } else if (e.key === "Escape") {
        closeCmdPalette();
        closeModal();
      } else if (e.key.toLowerCase() === "f" && !inField && app.activeView === "canvas") {
        fitToView();
      }
    });

    window.addEventListener("resize", () => {
      drawMinimap();
    });
  }

  // --- BOOT ---
  async function init() {
    bindEvents();
    requestAnimationFrame(animatePulses);

    const saved = loadSavedConn();
    if (saved.workerUrl && saved.adminToken) {
      app.conn = saved;
    } else {
      const boot = await tryLocalBoot();
      if (boot) saveConn(boot);
    }

    if (app.conn.workerUrl && app.conn.adminToken) {
      await syncFromWorker(true);
    } else {
      loadOfflineMode();
    }
  }

  init();
}());
