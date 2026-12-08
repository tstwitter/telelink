import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { resolveDestination, buildFastRedirectUrl } = require("../redirect.js");

const ROOT = path.resolve(import.meta.dirname, "..");

test("config.json está sincronizado com os 30 links apontando para Islandclub_bot?start=<nome>", () => {
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf8"));
  const keys = Object.keys(config.destinos);
  assert.equal(keys.length, 30);
  assert.equal(Object.prototype.hasOwnProperty.call(config.destinos, "-"), false);
  for (const key of keys) {
    assert.equal(
      config.destinos[key],
      `https://t.me/Islandclub_bot?start=${key}`,
      `Destino incorreto para ${key}`
    );
  }
  for (const [folder, members] of Object.entries(config.grupos)) {
    for (const member of members) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(config.destinos, member),
        `Membro ${member} da pasta ${folder} não existe em destinos`
      );
    }
  }
});

test("resolveDestination suporta busca exata, case-insensitive e bloqueia entradas inválidas", () => {
  const config = {
    destinos: {
      Radartrans: "https://t.me/Islandclub_bot?start=Radartrans",
      hubTS: "https://t.me/Islandclub_bot?start=hubTS"
    },
    enviarOrigemAoBot: false
  };
  assert.equal(
    resolveDestination(config, "?bot=Radartrans"),
    "https://t.me/Islandclub_bot?start=Radartrans"
  );
  assert.equal(
    resolveDestination(config, "?bot=radartrans"),
    "https://t.me/Islandclub_bot?start=Radartrans"
  );
  assert.throws(() => resolveDestination(config, "?bot=desconhecido"));
  assert.throws(() => resolveDestination(config, "?bot=toString"));
  assert.throws(() => resolveDestination(config, "?bot=../evil"));
  assert.throws(() =>
    resolveDestination({ destinos: { ruim: "https://evil.com/bot" } }, "?bot=ruim")
  );
});

test("buildFastRedirectUrl gera URL limpa para o Worker e ignora src inválido", () => {
  assert.equal(
    buildFastRedirectUrl("?bot=sinfuldolls&src=bio_x"),
    "https://telelink-bot.ghostlab.cfd/go?bot=sinfuldolls&src=bio_x"
  );
  assert.equal(
    buildFastRedirectUrl("?bot=sinfuldolls&src=invalido!!"),
    "https://telelink-bot.ghostlab.cfd/go?bot=sinfuldolls"
  );
  assert.throws(() => buildFastRedirectUrl("?bot=../x"));
});
