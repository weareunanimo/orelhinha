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
2. **Segredos (opcionais):** no projeto, Settings, Variables and Secrets, tipo Secret, em Production. Cada um liga uma parte sozinho, sem mexer no código:
   - `RESEND_API_KEY`, chave do Resend (resend.com). Liga o login por código no e-mail e a estante salva na conta. Sem ela, o app funciona só no aparelho, como no artifact, e o botão Entrar não aparece.
   - `ANTHROPIC_API_KEY`, chave da Anthropic. Liga a IA. Sem ela, o app usa a busca na estante e o cadastro manual.
3. Se criar algum segredo, vá em Deployments, Retry deployment, para ele valer.

Variáveis opcionais: `EMAIL_FROM` (precisa do domínio verificado no Resend), `AI_MODEL` (padrão `claude-haiku-5-5`), `AI_DAILY_PER_USER` (60), `AI_DAILY_TOTAL` (1500), `EMAIL_DAILY_TOTAL` (90).

Sem domínio verificado no Resend, o código só chega no e-mail dono da conta Resend. Serve para testar sozinho.

## Rodar localmente

```
printf 'DEV_MODE=1\n' > .dev.vars
npx wrangler pages dev
```

Com `DEV_MODE=1` o código aparece preenchido no app e a IA devolve um livro de teste, sem chamar Resend nem Anthropic.
