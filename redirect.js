(function () {
  "use strict";

  const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
  const FAST_REDIRECT_URL = "https://telelink-bot.ghostlab.cfd/go";

  function lookupKey(destinos, key) {
    if (!destinos || typeof destinos !== "object" || !NAME_RE.test(key)) return null;
    if (Object.prototype.hasOwnProperty.call(destinos, key)) return key;
    const lower = key.toLowerCase();
    for (const candidate of Object.keys(destinos)) {
      if (candidate.toLowerCase() === lower) return candidate;
    }
    return null;
  }

  function resolveDestination(config, search) {
    const params = new URLSearchParams(search);
    const key = (params.get("bot") || "").trim();
    let selected = config && config.destino;
    if (config && config.destinos) {
      const matched = lookupKey(config.destinos, key);
      if (!matched) {
        throw new Error("Link não cadastrado.");
      }
      selected = config.destinos[matched];
    }
    if (typeof selected !== "string" || !selected.trim()) {
      throw new Error("Destino ainda não configurado.");
    }
    const trimmed = selected.trim();
    const destination = new URL(trimmed);
    if (
      !trimmed.startsWith("https://t.me/") ||
      destination.protocol !== "https:" ||
      destination.hostname !== "t.me" ||
      destination.port ||
      destination.username ||
      destination.password ||
      destination.pathname === "/" ||
      destination.pathname.length <= 1
    ) {
      throw new Error("Use um link completo https://t.me/ do bot ou canal.");
    }
    const source = (params.get("src") || "").trim();
    // Opt-in: não altera convites, canais ou parâmetros start existentes.
    if (
      config.enviarOrigemAoBot === true &&
      source &&
      NAME_RE.test(source) &&
      /^\/[A-Za-z0-9_]+bot\/?$/i.test(destination.pathname) &&
      !destination.searchParams.has("start")
    ) {
      destination.searchParams.set("start", source);
    }
    return destination.href;
  }

  function buildFastRedirectUrl(search, baseUrl = FAST_REDIRECT_URL) {
    const params = new URLSearchParams(search);
    const key = (params.get("bot") || "").trim();
    const source = (params.get("src") || "").trim();
    if (!NAME_RE.test(key)) {
      throw new Error("Link inválido.");
    }
    const destination = new URL(baseUrl);
    destination.searchParams.set("bot", key);
    if (NAME_RE.test(source)) {
      destination.searchParams.set("src", source);
    }
    return destination.href;
  }

  function recordAccess(config, search) {
    if (typeof navigator === "undefined" || typeof navigator.sendBeacon !== "function") return;
    if (!config || typeof config.metricasUrl !== "string" || !config.metricasUrl.trim()) return;
    const params = new URLSearchParams(search);
    const bot = (params.get("bot") || "").trim();
    const source = (params.get("src") || "").trim();
    if (!NAME_RE.test(bot)) return;
    try {
      const endpoint = new URL(config.metricasUrl.trim());
      if (endpoint.protocol !== "https:") return;
      const payload = JSON.stringify({
        bot,
        src: NAME_RE.test(source) ? source : null
      });
      navigator.sendBeacon(endpoint.href, new Blob([payload], { type: "text/plain" }));
    } catch {
      // Métricas nunca podem impedir o redirecionamento.
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { resolveDestination, buildFastRedirectUrl, recordAccess, lookupKey };
  }
}());
