# Controle pelo Telegram (Worker Instantâneo v2)

O bot roda diretamente no Cloudflare Worker (`cloudflare-bot-worker.js`), com respostas imediatas e alterações em tempo real no KV (`DESTINOS_KV`).

## Bindings e variáveis no Cloudflare Worker

- **KV Namespace:** `DESTINOS_KV`
- **D1 Database:** `DB` (`telelink-metrics`)
- **Secrets obrigatórios:**
  - `TELEGRAM_BOT_TOKEN`
  - `TELEGRAM_ADMIN_ID` (seu ID numérico pessoal — somente chat privado é aceito)
- **Secrets opcionais recomendados:**
  - `TELEGRAM_CHANNEL_ID` (canal para avisos de alteração, relatório diário e alertas de destino offline)
  - `WEBHOOK_SECRET` (opcional: se não definir, `/ativarseguranca` gera um token criptográfico automaticamente a partir do bot token)
  - `STATS_TOKEN` (opcional: libera consulta autenticada em `GET /config` via `Authorization: Bearer`)

## Ativação rápida após colar o novo Worker

Depois de colar `cloudflare-bot-worker.js` e clicar em **Deploy** no painel da Cloudflare, envie no privado do bot:

```text
/destinotodos https://t.me/Islandclub_bot?start={nome}
/remover -
/ativarseguranca
/saude
```

1. `/destinotodos` atualiza todos os links salvos no KV usando o nome de cada perfil em `start=...`.
2. `/remover -` limpa a entrada solta `"-"` antiga da pasta `vazados`.
3. `/ativarseguranca` registra o `secret_token` no webhook do Telegram e trava o endpoint `/webhook` contra requisições forjadas.
4. `/saude` confirma ao vivo se todos os bots/canais de destino estão online no Telegram.

## Comandos disponíveis

### Métricas e monitoramento
- `/resumo` — painel geral (hoje vs ontem com %, 7d, 30d, por pasta, top 5 e links zerados em 7d)
- `/ranking todos hoje` — ranking geral (`hoje`, `ontem`, `7d` ou `30d`)
- `/ranking Trans 7d` — ranking de uma pasta
- `/trafego sinfuldolls 7d` — acessos de um link específico
- `/saude` — verifica ao vivo se os bots/convites estão online
- `/relatorioagora` — dispara o relatório diário completo no canal

### Gerenciamento de links
- `/pastas` — lista pastas com botões interativos
- `/pasta Trans` — abre uma pasta mostrando links, destinos e botões de ranking
- `/listar` — resumo completo de soltos e pastas
- `/ver nome` — detalhes do link (fixo, curto direto, destino, pasta e cliques)
- `/link nome` — copia link fixo e link curto direto
- `/criar nome URL` — cria link solto (aceita `{nome}`)
- `/criarpasta Trans nome [URL]` — cria na pasta (se omitir a URL, herda automaticamente o padrão da pasta!)
- `/criarlote Trans URL nome1 nome2 ...` — cria vários links de uma vez
- `/destino nome URL` — altera o destino de um link (aceita `{nome}`)
- `/destinopasta Trans URL` — altera toda uma pasta (aceita `{nome}`)
- `/destinotodos URL` — altera todos os links cadastrados (aceita `{nome}`)
- `/mover nome PASTA` — move o link para outra pasta (ou `sempasta`)
- `/renomear antigo novo` — renomeia o link e atualiza `?start=antigo` automaticamente
- `/remover nome` — exclui permanentemente o link (KV + pasta)
- `/exportar` — gera backup JSON completo para sincronizar com `config.json`
- `/ativarseguranca` — ativa `secret_token` no webhook do Telegram
