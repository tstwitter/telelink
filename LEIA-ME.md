# Central de Links (Telelink v2)

Redirecionador instantâneo de links do Telegram para perfis do X/Twitter, controlado pelo Telegram via Cloudflare Worker + KV + D1, com página ultra-rápida e fallback automático no GitHub Pages.

## Como funciona

- **Link fixo (GitHub Pages):** `https://tstwitter.github.io/telelink/?bot=NOME`
  - Redireciona imediatamente para o Cloudflare Worker (`https://telelink-bot.ghostlab.cfd/go?bot=NOME`) sem carregamento extra de scripts.
  - Se o Worker estiver indisponível, carrega `config.json` automaticamente e oferece um botão de link direto reserva.
- **Link curto direto (sem hop):** `https://telelink-bot.ghostlab.cfd/NOME`
  - Redirecionamento HTTP 302 em um único salto direto para `https://t.me/...` (funciona até sem JavaScript).
- **Métricas reais:** acessos são gravados no D1 em segundo plano (`ctx.waitUntil`) sem atrasar o visitante, filtrando crawlers (`Twitterbot`, `TelegramBot`, `HEAD`, `prefetch`) para não inflar os números.
- **Templates dinâmicos (`{nome}`):** comandos de troca em lote e criação substituem `{nome}` automaticamente pelo nome de cada perfil (ex.: `https://t.me/Islandclub_bot?start={nome}`).

## Arquivos principais

- `cloudflare-bot-worker.js` — Worker único (pronto para colar na Cloudflare) com redirecionamento, bot Telegram, métricas D1, relatório diário e health-check de destinos.
- `index.html` — página de redirecionamento instantâneo no `<head>` (quase invisível) com visual limpo estilo Telegram e fallback para `config.json`.
- `config.json` — cópia pública de reserva com todos os destinos sincronizados.
- `redirect.js` — módulo testável de resolução/validação de destinos.
- `cloudflare-metrics/` — Worker auxiliar de métricas D1.
- `tests/` — testes automatizados (Node.js e Python), executados no GitHub Actions a cada push.

## Atualizar o Worker na Cloudflare

1. Abra o painel da Cloudflare → **Workers & Pages** → seu Worker (`telelink-bot`) → **Edit code**.
2. Cole todo o conteúdo de `cloudflare-bot-worker.js` e clique em **Deploy**.
3. No privado do bot no Telegram, envie os comandos de atualização necessários (veja `ATIVAR-BOT.md`).

## Testes locais

```powershell
node --test tests/test_worker.mjs tests/test_redirect.mjs cloudflare-metrics/test/worker.test.js
python -m unittest discover -s tests -v
```
