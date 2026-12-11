# Orelhinha

Seu cantinho de leitura. App web instalável (PWA) hospedado no Cloudflare Pages, com banco D1.

## Estrutura

- `public/` é o site. `index.html` é o mesmo app do artifact do Claude, com duas pontes que não fazem nada dentro do Claude.
- `public/orelhinha-cloud.js` faz o papel do `window.claude.use` fora do Claude: conta, banco, IA e downloads, usando a API abaixo.
- `functions/api/[[path]].js` é a API (Pages Functions): login por código no e-mail, estante salva por usuário e chamada à IA com limite diário.

O login é por código de 6 números digitado no app, e não por link mágico, porque no iPhone o app instalado na tela de início não compartilha cookies com o Safari.

As tabelas do banco são criadas sozinhas na primeira chamada. Não há migração para rodar.

## Publicar no Cloudflare

O banco D1 `orelhinha` já existe e já tem as tabelas. O `wrangler.toml` liga o banco ao site como `DB` e define a pasta `public`, então nada disso se configura no painel.

1. **Site:** Workers & Pages, Create, Pages, Connect to Git, repositório `orelhinha`. O nome do projeto precisa ser `orelhinha`. Framework preset None, build command vazio, build output directory `public`.
2. **Segredos:** no projeto, Settings, Variables and Secrets, tipo Secret, em Production:
   - `RESEND_API_KEY`, chave do Resend (resend.com), para mandar o código por e-mail
   - `ANTHROPIC_API_KEY`, opcional. Sem ela a IA fica desligada e o app usa os caminhos sem IA (busca na estante, cadastro manual). Com ela, liga sozinha.
3. Deployments, Retry deployment, para os segredos valerem.

Variáveis opcionais: `EMAIL_FROM` (precisa do domínio verificado no Resend), `AI_MODEL` (padrão `claude-haiku-5-5`), `AI_DAILY_PER_USER` (60), `AI_DAILY_TOTAL` (1500), `EMAIL_DAILY_TOTAL` (90).

Sem domínio verificado no Resend, o código só chega no e-mail dono da conta Resend. Serve para testar sozinho.

## Rodar localmente

```
printf 'DEV_MODE=1\n' > .dev.vars
npx wrangler pages dev
```

Com `DEV_MODE=1` o código aparece preenchido no app e a IA devolve um livro de teste, sem chamar Resend nem Anthropic.
