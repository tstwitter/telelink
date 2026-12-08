import assert from "node:assert/strict";
import test from "node:test";
import worker, { rangeFor, timingSafeEqual } from "../src/worker.js";

test("período de hoje começa à meia-noite de São Paulo", () => {
  const now = Date.UTC(2026, 9, 28, 2, 55);
  const range = rangeFor("today", now);
  assert.equal(range.start, Date.UTC(2026, 9, 27, 3, 0));
  assert.equal(range.end, now);
});

test("período de ontem fecha exatamente o dia anterior em São Paulo", () => {
  const now = Date.UTC(2026, 9, 28, 15, 0);
  const range = rangeFor("yesterday", now);
  assert.equal(range.start, Date.UTC(2026, 9, 27, 3, 0));
  assert.equal(range.end, Date.UTC(2026, 9, 28, 3, 0));
  assert.equal(range.label, "ontem");
});

test("stats rejeita requisição quando STATS_TOKEN não está configurado", async () => {
  const req = new Request("https://metrics.example/stats?period=today", {
    headers: { authorization: "Bearer undefined" }
  });
  const res = await worker.fetch(req, { ALLOWED_ORIGIN: "https://tstwitter.github.io" });
  assert.equal(res.status, 401);
});

test("stats autentica corretamente com Bearer token válido", async () => {
  const env = {
    STATS_TOKEN: "segredo-forte-123",
    ALLOWED_ORIGIN: "https://tstwitter.github.io",
    DB: {
      prepare() {
        return {
          bind() {
            return {
              async all() {
                return { results: [{ bot: "sinfuldolls", clicks: 42 }] };
              }
            };
          }
        };
      }
    }
  };
  const req = new Request("https://metrics.example/stats?period=today", {
    headers: { authorization: "Bearer segredo-forte-123" }
  });
  const res = await worker.fetch(req, env);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.deepEqual(data.counts, [{ bot: "sinfuldolls", clicks: 42 }]);
});

test("timingSafeEqual diferencia strings iguais e distintas", () => {
  assert.equal(timingSafeEqual("abc", "abc"), true);
  assert.equal(timingSafeEqual("abc", "abd"), false);
  assert.equal(timingSafeEqual("", ""), false);
});
