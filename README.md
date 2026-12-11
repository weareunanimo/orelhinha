# Orelhinha

Seu cantinho de leitura. App web instalável (PWA) hospedado no Cloudflare Pages, com banco D1.

## Estrutura

- `public/` é o site. `index.html` é o mesmo app do artifact do Claude, com duas pontes que não fazem nada dentro do Claude.
- `public/orelhinha-cloud.js` faz o papel do `window.claude.use` fora do Claude: conta, banco, IA e downloads, usando a API abaixo.
- `functions/api/[[path]].js` é a API (Pages Functions): login por código no e-mail, estante salva por usuário e chamada à IA com limite diário.

O login é por código de 6 números digitado no app, e não por link mágico, porque no iPhone o app instalado na tela de início não compartilha cookies com o Safari.

As tabelas do banco são criadas sozinhas na primeira chamada. Não há migração para rodar.

## Publicar no Cloudflare

1. **Banco:** Workers & Pages, D1, Create database, nome `orelhinha`.
2. **Site:** Workers & Pages, Create, Pages, Connect to Git, repositório `orelhinha`.
   - Framework preset: None
   - Build command: vazio
   - Build output directory: `public`
3. **Ligar o banco:** no projeto Pages, Settings, Bindings, Add, D1 database. Nome da variável `DB`, banco `orelhinha`.
4. **Segredos:** Settings, Variables and Secrets, tipo Secret:
   - `ANTHROPIC_API_KEY`, chave da Anthropic (console.anthropic.com)
   - `RESEND_API_KEY`, chave do Resend (resend.com), para mandar o código por e-mail
5. Retry deployment para valer os bindings.

Variáveis opcionais: `EMAIL_FROM` (precisa do domínio verificado no Resend), `AI_MODEL` (padrão `claude-haiku-5-5`), `AI_DAILY_PER_USER` (60), `AI_DAILY_TOTAL` (1500), `EMAIL_DAILY_TOTAL` (90).

Sem domínio verificado no Resend, o código só chega no e-mail dono da conta Resend. Serve para testar sozinho.

## Rodar localmente

```
printf 'DEV_MODE=1\n' > .dev.vars
npx wrangler pages dev public --d1 DB=orelhinha-local
```

Com `DEV_MODE=1` o código aparece preenchido no app e a IA devolve um livro de teste, sem chamar Resend nem Anthropic.
