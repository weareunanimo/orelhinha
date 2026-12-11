/* Orelhinha na nuvem.
   O app foi feito como artifact do Claude e fala com window.claude.use('db' | 'user' | 'sample' | 'downloads').
   Fora do Claude, este arquivo oferece essas mesmas peças usando a API do próprio site (/api).
   Assim o index.html continua igual ao do artifact, e as mudanças passam de um para o outro sem adaptação. */
(function () {
  'use strict';
  if (window.claude && typeof window.claude.use === 'function') return; // dentro do Claude, usa o original

  // Logo depois de entrar: grava a estante da conta neste aparelho antes de o app ler o armazenamento.
  try {
    var pull = sessionStorage.getItem('oc-pull');
    if (pull) { sessionStorage.removeItem('oc-pull'); pull = JSON.parse(pull); if (pull && pull.k && pull.v) localStorage.setItem(pull.k, JSON.stringify(pull.v)); }
  } catch (e) {}

  // O que o servidor tem ligado. Sem login, o app funciona só neste aparelho, como no artifact.
  var statusPromise = fetch('/api/status', { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : {}; })
    .catch(function () { return {}; });

  var mePromise = null;
  function me() {
    if (!mePromise) {
      mePromise = statusPromise.then(function (st) {
        if (!st.login) return null;
        return fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' })
          .then(function (r) { return r.ok ? r.json() : null; });
      }).catch(function () { return null; });
    }
    return mePromise;
  }

  function api(path, opts) {
    opts = opts || {};
    opts.credentials = 'same-origin';
    opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    return fetch('/api/' + path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (b) {
        if (!r.ok) { var e = new Error(b.error || 'Erro ' + r.status); e.status = r.status; throw e; }
        return b;
      });
    });
  }

  /* ---------- peças que o app pede ---------- */

  var userMod = { id: function () { return me().then(function (m) { return m ? m.id : null; }); } };

  var dbMod = {
    collection: function () {
      return {
        doc: function (name) {
          return {
            get: function () {
              return api('doc/' + encodeURIComponent(name), { method: 'GET' }).then(function (b) {
                return { exists: !!b.exists, data: function () { return b.data; } };
              });
            },
            set: function (obj) {
              return api('doc/' + encodeURIComponent(name), { method: 'PUT', body: JSON.stringify(obj) });
            }
          };
        }
      };
    }
  };

  var IMG_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

  function shrinkImage(file) {
    // Fotos de celular passam fácil de 5 MB. Reduz para no máximo 1568 px e manda em JPEG.
    var load = window.createImageBitmap ? createImageBitmap(file) : new Promise(function (ok, no) {
      var im = new Image(); im.onload = function () { ok(im); }; im.onerror = no; im.src = URL.createObjectURL(file);
    });
    return load.then(function (img) {
      var w = img.width, h = img.height, k = Math.min(1, 1568 / Math.max(w, h));
      var c = document.createElement('canvas');
      c.width = Math.round(w * k); c.height = Math.round(h * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      var url = c.toDataURL('image/jpeg', 0.85);
      return { type: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) };
    });
  }

  function parseJson(text) {
    var t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    try { return JSON.parse(t); } catch (e) {}
    var a = t.indexOf('['), o = t.indexOf('{');
    var start = a < 0 ? o : (o < 0 ? a : Math.min(a, o));
    if (start < 0) throw new Error('A IA não respondeu em JSON.');
    var end = Math.max(t.lastIndexOf(']'), t.lastIndexOf('}'));
    return JSON.parse(t.slice(start, end + 1));
  }

  var sampleMod = {
    json: function (prompt, opts) {
      opts = opts || {};
      var file = opts.images ? (Array.isArray(opts.images) ? opts.images[0] : opts.images) : null;
      var prep = file ? shrinkImage(file) : Promise.resolve(null);
      return prep.then(function (image) {
        var body = { prompt: String(prompt) };
        if (image) body.image = image;
        return api('ai', { method: 'POST', body: JSON.stringify(body), signal: opts.signal });
      }).then(function (b) { return parseJson(b.text); });
    },
    limits: function () { return Promise.resolve({ images: { mediaTypes: IMG_TYPES } }); }
  };

  var downloadsMod = {
    save: function (o) {
      var blob = o.data instanceof Blob ? o.data : new Blob([o.data], { type: 'application/octet-stream' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = o.filename || 'orelhinha';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      return Promise.resolve();
    }
  };

  window.claude = {
    use: function (name) {
      if (name === 'user') return Promise.resolve(userMod);
      if (name === 'db') return Promise.resolve(dbMod);
      if (name === 'downloads') return Promise.resolve(downloadsMod);
      // A IA fica para quem entrou na conta, e só quando o servidor tem a chave ligada.
      if (name === 'sample') return me().then(function (m) { return m && m.ai ? sampleMod : null; });
      return Promise.resolve(null);
    }
  };

  /* ---------- entrar e sair ---------- */

  var css = document.createElement('style');
  css.textContent =
    '#dlg-oc input{background:var(--surface);border:1.5px solid var(--line);border-radius:12px;padding:10px 14px;min-height:48px;width:100%;box-sizing:border-box;font:inherit;font-size:16px;color:var(--ink);margin-top:14px;}' +
    '#dlg-oc input.code{letter-spacing:6px;font-size:22px;font-weight:700;text-align:center;}' +
    '#dlg-oc input:focus-visible{outline:3px solid var(--gold);outline-offset:2px;}' +
    '#dlg-oc .oc-err{color:var(--danger,#B3261E);font-size:14px;margin:10px 0 0;}' +
    '#dlg-oc .oc-link{background:none;border:0;padding:12px 0 0;color:var(--muted);text-decoration:underline;cursor:pointer;font:inherit;font-size:14px;}' +
    '#dlg-oc .cdlg-act .btn{white-space:nowrap;padding-left:12px;padding-right:12px;}' +
    '.oc-who{margin:12px 0 0;font-size:14px;color:var(--muted);line-height:1.5;word-break:break-all;}';
  document.head.appendChild(css);

  var step = 'email', email = '', busy = false, err = '';

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }

  function dlg() {
    var d = document.getElementById('dlg-oc');
    if (d) return d;
    d = document.createElement('dialog');
    d.id = 'dlg-oc'; d.className = 'cdlg'; d.setAttribute('aria-labelledby', 'oc-t');
    d.innerHTML = '<div class="cdlg-in"><form id="oc-form" novalidate></form></div>';
    document.body.appendChild(d);
    d.addEventListener('click', function (e) { if (e.target === d) closeLogin(); });
    d.querySelector('form').addEventListener('submit', function (e) { e.preventDefault(); submit(); });
    d.addEventListener('click', function (e) {
      var b = e.target.closest('[data-oc-step]'); if (!b) return;
      if (b.getAttribute('data-oc-step') === 'cancel') { closeLogin(); return; }
      step = 'email'; err = ''; render();
    });
    return d;
  }

  function render() {
    var f = dlg().querySelector('form'), h;
    if (step === 'email') {
      h = '<h2 id="oc-t">Entrar no Orelhinha</h2>' +
        '<p>Mando um código para o seu e-mail. Sem senha para esquecer, que já basta o marcador de página.</p>' +
        '<label class="sr" for="oc-email">E-mail</label>' +
        '<input id="oc-email" type="email" inputmode="email" autocomplete="email" placeholder="seu@email.com" value="' + esc(email) + '" required>' +
        (err ? '<p class="oc-err" role="alert">' + esc(err) + '</p>' : '') +
        '<div class="cdlg-act"><button type="button" class="btn" data-oc-step="cancel">Cancelar</button>' +
        '<button type="submit" class="btn primary"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Enviando…' : 'Enviar código') + '</button></div>';
    } else {
      h = '<h2 id="oc-t">Confira seu e-mail</h2>' +
        '<p>Mandei um código de 6 números para <b>' + esc(email) + '</b>. Ele vale por 15 minutos.</p>' +
        '<label class="sr" for="oc-code">Código</label>' +
        '<input id="oc-code" class="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" placeholder="000000" required>' +
        (err ? '<p class="oc-err" role="alert">' + esc(err) + '</p>' : '') +
        '<button type="button" class="oc-link" data-oc-step="email">Usar outro e-mail ou pedir outro código</button>' +
        '<div class="cdlg-act"><button type="button" class="btn" data-oc-step="cancel">Cancelar</button>' +
        '<button type="submit" class="btn primary"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Entrando…' : 'Entrar') + '</button></div>';
    }
    var keep = document.activeElement && document.activeElement.id;
    f.innerHTML = h;
    var focus = document.getElementById(keep) || f.querySelector('input');
    if (focus && !busy) focus.focus();
  }

  function submit() {
    if (busy) return;
    if (step === 'email') {
      email = (document.getElementById('oc-email').value || '').trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) { err = 'Esse e-mail não parece certo.'; render(); return; }
      busy = true; err = ''; render();
      api('auth/start', { method: 'POST', body: JSON.stringify({ email: email }) }).then(function (b) {
        busy = false; step = 'code'; render();
        if (b.devCode) { document.getElementById('oc-code').value = b.devCode; } // só no teste local
      }, function (e) { busy = false; err = e.message; render(); });
    } else {
      var code = (document.getElementById('oc-code').value || '').replace(/\D/g, '');
      if (code.length !== 6) { err = 'O código tem 6 números.'; render(); return; }
      busy = true; err = ''; render();
      api('auth/verify', { method: 'POST', body: JSON.stringify({ email: email, code: code }) }).then(function () {
        // Ao entrar, a estante da conta vale mais que a deste aparelho: ela é gravada aqui antes de recarregar.
        // Sem isso, um aparelho novo que fechou o onboarding teria uma data de mudança mais recente e
        // sobrescreveria a conta. A cópia local fica guardada à parte. Se a conta ainda não tem estante,
        // a deste aparelho sobe.
        return api('doc/estante', { method: 'GET' }).then(function (b) {
          var app = window.orelhinhaApp || {};
          var had = b && b.exists;
          try {
            var local = app.lsKey ? localStorage.getItem(app.lsKey) : null;
            if (had && local) localStorage.setItem('orelhinha-copia-antes-de-entrar', local);
            // O app salva o estado em memória ao sair da página, então a troca só acontece depois de recarregar.
            if (had && app.lsKey && b.data && b.data.state) sessionStorage.setItem('oc-pull', JSON.stringify({ k: app.lsKey, v: b.data.state }));
            sessionStorage.setItem('oc-toast', had ? 'Pronto. Sua estante voltou para este aparelho.' : 'Pronto. Sua estante agora fica salva na sua conta.');
          } catch (e) {}
        }, function () {});
      }).then(function () {
        location.reload();
      }, function (e) { busy = false; err = e.message; render(); var c = document.getElementById('oc-code'); if (c) c.select(); });
    }
  }

  function openLogin() {
    step = 'email'; err = ''; busy = false; render();
    var d = dlg(); if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
    var i = d.querySelector('input'); if (i) i.focus();
  }
  function closeLogin() {
    var d = document.getElementById('dlg-oc'); if (!d) return;
    if (typeof d.close === 'function') { if (d.open) d.close(); } else d.removeAttribute('open');
  }

  function logout() {
    // Antes de sair, garante que a última mudança foi para a conta. Depois limpa a cópia deste aparelho,
    // para a próxima pessoa que entrar aqui não herdar a estante de quem saiu.
    var app = window.orelhinhaApp || {};
    var flush = (typeof app.saveNow === 'function') ? app.saveNow() : Promise.resolve();
    return Promise.resolve(flush).catch(function () {}).then(function () {
      return api('auth/logout', { method: 'POST', body: '{}' });
    }).then(function () {
      try { if (app.lsKey) localStorage.removeItem(app.lsKey); sessionStorage.setItem('oc-toast', 'Você saiu. Sua estante continua guardada na conta.'); } catch (e) {}
      location.reload();
    }, function () { if (typeof app.toast === 'function') app.toast('Não consegui sair agora. Tente de novo.'); var b = document.querySelector('[data-oc="logout"]'); if (b) { b.disabled = false; b.textContent = 'Sair da conta'; } });
  }

  var who = null, loginOn = false;
  statusPromise.then(function (st) { loginOn = !!st.login; return me(); }).then(function (m) { who = m; var app = window.orelhinhaApp; if (app && typeof app.renderPerfil === 'function') { try { app.renderPerfil(); } catch (e) {} } });

  window.orelhinhaCloud = {
    // Trecho que o Perfil mostra no cartão "Dados e privacidade".
    perfilHTML: function () {
      if (!loginOn) return '';
      if (who) {
        return '<p class="oc-who">Conta: ' + esc(who.email) + '</p>' +
          '<div class="pf-stack"><button type="button" class="btn" data-oc="logout">Sair da conta</button></div>';
      }
      return '<div class="pf-stack"><button type="button" class="btn primary" data-oc="login">Entrar para salvar na sua conta</button></div>';
    }
  };

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-oc]'); if (!b) return;
    var k = b.getAttribute('data-oc');
    if (k === 'login') openLogin();
    else if (k === 'logout') { b.disabled = true; b.textContent = 'Saindo…'; logout(); }
  });

  window.addEventListener('load', function () {
    var t = null; try { t = sessionStorage.getItem('oc-toast'); sessionStorage.removeItem('oc-toast'); } catch (e) {}
    if (t) setTimeout(function () { var app = window.orelhinhaApp; if (app && typeof app.toast === 'function') app.toast(t); }, 400);
  });
})();
