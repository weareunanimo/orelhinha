// Orelhinha API, chamada pelo Worker (src/worker.js) para tudo em /api.
// Rotas:
//   POST /api/auth/start   {email}         envia um código de 6 dígitos por e-mail
//   POST /api/auth/verify  {email, code}   troca o código por uma sessão (cookie)
// Código digitado no app, e não link, porque no iPhone o app instalado na tela de início
// não compartilha cookies com o Safari: um link abriria a sessão no lugar errado.
//   POST /api/auth/logout                  encerra a sessão
//   GET  /api/status                       {login, ai}: o que está ligado neste servidor
//   GET  /api/me                           {id, email, ai} ou 401
//   GET  /api/doc/:name                    documento JSON do usuário (ex.: estante)
//   PUT  /api/doc/:name                    grava o documento
//   POST /api/ai          {prompt, image?} chama a IA e devolve {text}
//
// Bindings esperados (wrangler.toml e, para segredos, Worker > Settings > Variables and Secrets):
//   DB                  banco D1
//   ANTHROPIC_API_KEY   secret opcional; sem ele a IA fica desligada
//   RESEND_API_KEY      secret opcional; sem ele o login fica desligado e o app funciona só no aparelho
//   EMAIL_FROM          opcional, ex.: "Orelhinha <oi@orelhinha.app>"
//   AI_MODEL            opcional, padrão claude-haiku-5-5
//   AI_DAILY_PER_USER   opcional, padrão 60
//   AI_DAILY_TOTAL      opcional, padrão 1500
//   EMAIL_DAILY_TOTAL   opcional, padrão 90 (o plano grátis do Resend manda 100 por dia)
//   DEV_MODE            só para teste local: "1" devolve o código na resposta e simula a IA

const SESSION_COOKIE = 'orel_s';
const SESSION_DAYS = 365;
const CODE_MINUTES = 15;
const CODE_ATTEMPTS = 5;
const DOC_MAX_BYTES = 1500000;
const DOC_NAMES = new Set(['estante']);

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS login_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, hash TEXT NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS login_codes_email ON login_codes(email, created_at)`,
  `CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS docs (user_id TEXT NOT NULL, name TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, name))`,
  `CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, n INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, detail TEXT)`
];
let schemaReady = false;

async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((q) => db.prepare(q)));
  schemaReady = true;
}

export async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '');
  try {
    if (!env.DB) return json({ error: 'Banco não configurado.' }, 500);
    await ensureSchema(env.DB);

    // Escritas só da própria origem. Bloqueia formulários de outros sites usando o cookie.
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const origin = request.headers.get('Origin');
      if (origin && origin !== url.origin) return json({ error: 'Origem não permitida.' }, 403);
    }

    if (path === 'status' && request.method === 'GET') return json({ login: loginOn(env), ai: aiOn(env) });
    if (path.startsWith('auth/') && path !== 'auth/logout' && !loginOn(env)) return json({ error: 'O login está desligado.' }, 503);
    if (path === 'auth/start' && request.method === 'POST') return authStart(request, env);
    if (path === 'auth/verify' && request.method === 'POST') return authVerify(request, env, url);
    if (path === 'auth/logout' && request.method === 'POST') return authLogout(request, env);

    const user = await currentUser(request, env);
    if (path === 'me' && request.method === 'GET') {
      return user ? json({ id: user.id, email: user.email, ai: aiOn(env) }) : json({ error: 'Sem sessão.' }, 401);
    }
    if (!user) return json({ error: 'Entre na sua conta.' }, 401);

    const docMatch = path.match(/^doc\/([a-z0-9-]{1,40})$/);
    if (docMatch) {
      if (!DOC_NAMES.has(docMatch[1])) return json({ error: 'Documento desconhecido.' }, 404);
      if (request.method === 'GET') return docGet(env, user, docMatch[1]);
      if (request.method === 'PUT') return docPut(request, env, user, docMatch[1]);
    }
    if (path === 'ai' && request.method === 'POST') {
      if (!aiOn(env)) return json({ error: 'A IA está desligada.' }, 503);
      return ai(request, env, user);
    }

    return json({ error: 'Rota não encontrada.' }, 404);
  } catch (e) {
    console.error('api error', path, e && e.stack || e);
    try { await logEvent(env, 'api_error', path + ' ' + String(e && e.message || e).slice(0, 300)); } catch (x) {}
    return json({ error: 'Erro no servidor.' }, 500);
  }
}

/* ---------- auth ---------- */

// O login depende de mandar o código por e-mail. Sem a chave do Resend, fica desligado.
function loginOn(env) { return !!env.RESEND_API_KEY || env.DEV_MODE === '1'; }

function cleanEmail(v) {
  const email = String(v || '').trim().toLowerCase();
  return /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(email) ? email : '';
}

async function authStart(request, env) {
  const body = await readJson(request, 2000);
  const email = cleanEmail(body && body.email);
  if (!email) return json({ error: 'Esse e-mail não parece certo.' }, 400);

  const now = Date.now();
  const recent = await env.DB.prepare('SELECT created_at FROM login_codes WHERE email = ? ORDER BY created_at DESC LIMIT 1').bind(email).first();
  if (recent && now - recent.created_at < 60000) return json({ error: 'Espere um minuto antes de pedir outro código.' }, 429);

  const dev = env.DEV_MODE === '1';
  if (!dev) {
    if (!env.RESEND_API_KEY) return json({ error: 'Envio de e-mail não configurado.' }, 500);
    const ok = await bump(env, 'email:' + day(now), num(env.EMAIL_DAILY_TOTAL, 90));
    if (!ok) return json({ error: 'Muitos pedidos hoje. Tente amanhã.' }, 429);
  }

  const code = randomCode();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM login_codes WHERE expires_at < ?').bind(now - 86400000),
    env.DB.prepare('UPDATE login_codes SET used = 1 WHERE email = ? AND used = 0').bind(email),
    env.DB.prepare('INSERT INTO login_codes (email, hash, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .bind(email, await sha256(email + ':' + code), now + CODE_MINUTES * 60000, now)
  ]);

  if (dev) return json({ ok: true, devCode: code });

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.EMAIL_FROM || 'Orelhinha <onboarding@resend.dev>',
      to: [email],
      subject: code + ' é o seu código do Orelhinha',
      text: 'Seu código para entrar no Orelhinha: ' + code + '\n\nEle vale por ' + CODE_MINUTES + ' minutos. Se não foi você que pediu, ignore este e-mail.',
      html: emailHtml(code)
    })
  });
  if (!res.ok) {
    const detail = res.status + ' ' + (await res.text()).slice(0, 500);
    console.error('resend', detail);
    await logEvent(env, 'resend_error', detail);
    return json({ error: 'Não consegui enviar o e-mail agora.' }, 502);
  }
  await logEvent(env, 'code_sent', email.replace(/^(.).*(@.*)$/, '$1***$2'));
  return json({ ok: true });
}

async function authVerify(request, env, url) {
  const body = await readJson(request, 2000);
  const email = cleanEmail(body && body.email);
  const code = String((body && body.code) || '').replace(/\D/g, '');
  if (!email || code.length !== 6) return json({ error: 'Confira o código.' }, 400);

  const now = Date.now();
  const row = await env.DB.prepare('SELECT id, hash, attempts FROM login_codes WHERE email = ? AND used = 0 AND expires_at > ? ORDER BY created_at DESC LIMIT 1')
    .bind(email, now).first();
  if (!row) return json({ error: 'Esse código expirou. Peça outro.' }, 400);
  if (row.attempts >= CODE_ATTEMPTS) return json({ error: 'Tentativas demais. Peça outro código.' }, 429);

  if (row.hash !== await sha256(email + ':' + code)) {
    await env.DB.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE id = ?').bind(row.id).run();
    const left = CODE_ATTEMPTS - row.attempts - 1;
    return json({ error: left > 0 ? 'Código errado. Você tem mais ' + left + (left === 1 ? ' tentativa.' : ' tentativas.') : 'Tentativas demais. Peça outro código.' }, 400);
  }
  // Marca como usado só se ninguém usou antes, para o código valer uma vez.
  const done = await env.DB.prepare('UPDATE login_codes SET used = 1 WHERE id = ? AND used = 0 RETURNING id').bind(row.id).first();
  if (!done) return json({ error: 'Esse código já foi usado. Peça outro.' }, 400);

  let user = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (!user) {
    await env.DB.prepare('INSERT OR IGNORE INTO users (id, email, created_at) VALUES (?, ?, ?)').bind(crypto.randomUUID(), email, now).run();
    user = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  }

  const sid = randomToken(32);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO sessions (hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256(sid), user.id, now + SESSION_DAYS * 86400000, now)
  ]);

  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  headers.append('Set-Cookie', cookie(SESSION_COOKIE, sid, SESSION_DAYS * 86400, url));
  return new Response(JSON.stringify({ ok: true, id: user.id, email }), { headers });
}

async function authLogout(request, env) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (sid) await env.DB.prepare('DELETE FROM sessions WHERE hash = ?').bind(await sha256(sid)).run();
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  headers.append('Set-Cookie', cookie(SESSION_COOKIE, '', 0, new URL(request.url)));
  return new Response(JSON.stringify({ ok: true }), { headers });
}

async function currentUser(request, env) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid || sid.length > 100) return null;
  return env.DB.prepare('SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires_at > ?')
    .bind(await sha256(sid), Date.now()).first();
}

/* ---------- docs ---------- */

async function docGet(env, user, name) {
  const row = await env.DB.prepare('SELECT data, updated_at FROM docs WHERE user_id = ? AND name = ?').bind(user.id, name).first();
  if (!row) return json({ exists: false });
  return json({ exists: true, data: JSON.parse(row.data), updated_at: row.updated_at });
}

async function docPut(request, env, user, name) {
  const text = await request.text();
  if (text.length > DOC_MAX_BYTES) return json({ error: 'Estante grande demais para salvar.' }, 413);
  let data;
  try { data = JSON.parse(text); } catch (e) { return json({ error: 'JSON inválido.' }, 400); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return json({ error: 'Formato inválido.' }, 400);
  const now = Date.now();
  await env.DB.prepare('INSERT INTO docs (user_id, name, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, name) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
    .bind(user.id, name, text, now).run();
  return json({ ok: true, updated_at: now });
}

/* ---------- IA ---------- */

// A IA só liga quando existe a chave (ou no teste local). Sem ela, o app usa os caminhos sem IA.
function aiOn(env) { return !!env.ANTHROPIC_API_KEY || env.DEV_MODE === '1'; }

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

async function ai(request, env, user) {
  const body = await readJson(request, 6000000);
  const prompt = String((body && body.prompt) || '');
  if (!prompt || prompt.length > 20000) return json({ error: 'Pedido inválido.' }, 400);
  const img = body.image;
  if (img && (!IMAGE_TYPES.includes(img.type) || typeof img.data !== 'string' || img.data.length > 5500000)) {
    return json({ error: 'Imagem inválida.' }, 400);
  }

  const now = Date.now();
  if (!(await bump(env, 'ai:' + user.id + ':' + day(now), num(env.AI_DAILY_PER_USER, 60)))) {
    return json({ error: 'Você usou toda a IA de hoje. Amanhã tem mais.' }, 429);
  }
  if (!(await bump(env, 'ai:total:' + day(now), num(env.AI_DAILY_TOTAL, 1500)))) {
    return json({ error: 'A IA descansou por hoje. Tente amanhã.' }, 429);
  }

  if (env.DEV_MODE === '1' && !env.ANTHROPIC_API_KEY) {
    return json({ text: '[{"t":"Torto Arado","a":"Itamar Vieira Junior","p":264,"g":"Romance","s":"Duas irmãs no sertão baiano.","why":"Teste local."}]' });
  }
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'IA não configurada.' }, 500);

  const content = [];
  if (img) content.push({ type: 'image', source: { type: 'base64', media_type: img.type, data: img.data } });
  content.push({ type: 'text', text: prompt });

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      model: env.AI_MODEL || 'claude-haiku-5-5',
      max_tokens: 2000,
      messages: [{ role: 'user', content }]
    })
  });
  if (!res.ok) {
    console.error('anthropic', res.status, await res.text());
    return json({ error: 'A IA não respondeu agora.' }, 502);
  }
  const out = await res.json();
  const text = (out.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  return json({ text });
}

/* ---------- utilidades ---------- */

// Registro curto de falhas no próprio banco, para diagnóstico sem depender do painel. Guarda 200 linhas.
async function logEvent(env, kind, detail) {
  await env.DB.batch([
    env.DB.prepare('INSERT INTO events (at, kind, detail) VALUES (?, ?, ?)').bind(Date.now(), kind, detail || null),
    env.DB.prepare('DELETE FROM events WHERE id <= (SELECT MAX(id) - 200 FROM events)')
  ]);
}

async function bump(env, key, max) {
  const row = await env.DB.prepare('INSERT INTO counters (key, n) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET n = n + 1 RETURNING n').bind(key).first();
  return row.n <= max;
}

function day(ms) { return new Date(ms - 3 * 3600000).toISOString().slice(0, 10); }
function num(v, d) { const n = parseInt(v, 10); return n > 0 ? n : d; }

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

async function readJson(request, max) {
  const text = await request.text();
  if (text.length > max) return null;
  try { return JSON.parse(text); } catch (e) { return null; }
}

function randomCode() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return String(a[0] % 1000000).padStart(6, '0');
}

function randomToken(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function cookie(name, value, maxAge, url) {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function readCookie(request, name) {
  const h = request.headers.get('Cookie') || '';
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

function emailHtml(code) {
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;padding:32px 16px;background:#F7EFE3;font-family:Arial,Helvetica,sans-serif;color:#1d1d1b">
<div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px">
<p style="margin:0 0 8px;font-size:20px;font-weight:700">Seu código chegou.</p>
<p style="margin:0 0 20px;font-size:16px;line-height:1.5">Digite no Orelhinha para entrar. Ele vale por ${CODE_MINUTES} minutos.</p>
<p style="margin:0 0 24px;font-size:36px;font-weight:700;letter-spacing:8px;color:#015D47">${code}</p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#6b6b6b">Se não foi você que pediu, ignore este e-mail. Ninguém entra sem esse código.</p>
</div></body></html>`;
}
