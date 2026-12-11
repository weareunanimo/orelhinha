# Orelhinha

Seu cantinho de leitura. App web instalável (PWA) num Cloudflare Worker com arquivos estáticos e banco D1.

## Estrutura

- `public/` é o site. `index.html` é o mesmo app do artifact do Claude, com duas pontes que não fazem nada dentro do Claude.
- `public/orelhinha-cloud.js` faz o papel do `window.claude.use` fora do Claude: conta, banco, IA e downloads, usando a API abaixo.
- `src/worker.js` manda `/api` para `src/api.js` e o resto para os arquivos de `public/`.
- `src/api.js` é a API: login por código no e-mail, estante salva por usuário e IA com limite diário.

O login é por código de 6 números digitado no app, e não por link mágico, porque no iPhone o app instalado na tela de início não compartilha cookies com o Safari.

As tabelas do banco são criadas sozinhas na primeira chamada. Não há migração para rodar.

## Publicar

O Worker `orelhinha` está ligado a este repo pelo Workers Builds: cada push na `main` roda `npx wrangler deploy`. O `wrangler.toml` define os arquivos, o banco `DB` e o resto, então nada disso se configura no painel.

Segredos, no Worker, Settings, Variables and Secrets, tipo Secret. Cada um liga uma parte sozinho:
- `RESEND_API_KEY`, chave do Resend (resend.com). Liga o login por código e a estante salva na conta. Sem ela, o app funciona só no aparelho e o botão Entrar não aparece.
- `ANTHROPIC_API_KEY`, chave da Anthropic. Liga a IA. Sem ela, o app usa a busca na estante e o cadastro manual.

Variáveis opcionais: `EMAIL_FROM` (precisa do domínio verificado no Resend), `AI_MODEL` (padrão `claude-haiku-5-5`), `AI_DAILY_PER_USER` (60), `AI_DAILY_TOTAL` (1500), `EMAIL_DAILY_TOTAL` (90).

Sem domínio verificado no Resend, o código só chega no e-mail dono da conta Resend. Serve para testar sozinho.

## Rodar localmente

```
printf 'DEV_MODE=1\n' > .dev.vars
npx wrangler dev
```

Com `DEV_MODE=1` o código aparece preenchido no app e a IA devolve um livro de teste, sem chamar Resend nem Anthropic.
