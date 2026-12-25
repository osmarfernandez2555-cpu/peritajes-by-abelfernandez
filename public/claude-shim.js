// Peritajes by Abel Fernández — puente para correr la app fuera de claude.ai (Railway).
// En claude.ai la página ya trae window.claude; acá lo armamos contra nuestro server.js:
//   db        -> /api/doc y /api/col (PostgreSQL)
//   assets    -> /api/fotos (fotos guardadas en la base) servidas en /_blob/:id
//   sample    -> /api/ia (Claude de Anthropic con tu ANTHROPIC_API_KEY)
//   dictation -> reconocimiento de voz de Chrome (es-AR)
//   historico -> /api/historico, /api/pendientes y /api/pdf (planilla del AppSheet, panel y Drive)
//   downloads -> descarga directa del navegador
(function () {
  if (window.claude && window.claude.use) return;
  // App instalable (iPhone: Compartir → Agregar a inicio · Android: Instalar app)
  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));

  let TOKEN = '';
  try { TOKEN = localStorage.getItem('per_token') || ''; } catch (e) {}

  async function api(url, opts = {}, retry = true) {
    const headers = { ...(opts.headers || {}) };
    if (TOKEN) headers['x-api-key'] = TOKEN;
    const r = await fetch(url, { ...opts, headers });
    if (r.status === 401 && retry) {
      const t = window.prompt('Clave de acceso de Peritajes (APP_TOKEN):');
      if (t) { TOKEN = t.trim(); try { localStorage.setItem('per_token', TOKEN); } catch (e) {} return api(url, opts, false); }
    }
    let j = null;
    try { j = await r.json(); } catch (e) {}
    if (!r.ok || (j && j.ok === false)) {
      const err = new Error((j && j.error) || ('Error ' + r.status));
      err.code = r.status === 429 ? 'rate_limited' : (j && j.code) || 'server_error';
      throw err;
    }
    return j;
  }

  // ---------- db ----------
  const snap = (data) => ({ exists: data != null, data: () => (data == null ? undefined : data) });
  const db = {
    doc(path) {
      return {
        async get() { const j = await api('/api/doc/' + path); return snap(j.exists ? j.data : null); },
        async set(data) { await api('/api/doc/' + path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); },
        async delete() { await api('/api/doc/' + path, { method: 'DELETE' }); }
      };
    },
    collection(col) {
      return {
        async get() { const j = await api('/api/col/' + col); return { docs: j.docs.map(d => snap(d)), metadata: { fromCache: false } }; },
        onSnapshot(cb, onErr) {
          let stop = false, last = '';
          const tick = async () => {
            if (stop) return;
            try {
              const j = await api('/api/col/' + col);
              const key = JSON.stringify(j.docs.map(d => [d.id, d.actualizado]));
              if (key !== last) { last = key; cb({ docs: j.docs.map(d => snap(d)), metadata: { fromCache: false } }); }
            } catch (e) { if (onErr) onErr(e); }
            if (!stop) setTimeout(tick, document.hidden ? 30000 : 8000);
          };
          tick();
          return () => { stop = true; };
        }
      };
    }
  };

  // ---------- assets (fotos) ----------
  const assets = {
    async upload(blob) {
      const j = await api('/api/fotos', { method: 'POST', headers: { 'Content-Type': blob.type || 'image/jpeg' }, body: blob });
      return { id: j.id, url: '/_blob/' + j.id, sizeBytes: blob.size, contentType: blob.type };
    },
    async delete(id) { await api('/api/fotos/' + id, { method: 'DELETE' }); }
  };

  // ---------- IA ----------
  const b64 = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(blob); });
  async function pedirIA(input, opts = {}, json = false) {
    const prompt = typeof input === 'string' ? input : input.map(m => m.content).join('\n\n');
    const images = [];
    for (const im of (opts.images || [])) images.push({ mime: im.type || 'image/jpeg', b64: await b64(im) });
    const j = await api('/api/ia', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, images, json, tier: opts.modelTier || 'default' }) });
    return j.text || '';
  }
  const sample = async (input, opts) => ({ text: await pedirIA(input, opts), truncated: false });
  sample.json = async (input, opts) => {
    const t = await pedirIA(input, opts, true);
    const m = t.match(/[\[{][\s\S]*[\]}]/);
    if (!m) { const e = new Error('La IA no devolvió JSON'); e.code = 'bad_json'; throw e; }
    return JSON.parse(m[0]);
  };
  sample.limits = async () => ({ images: true, webSearch: false });

  // ---------- dictado (Chrome) ----------
  function crearDictado() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    const L = { p: [], f: [], s: [] };
    let rec = null, quiere = false, cortes = 0;
    document.addEventListener('visibilitychange', () => { if (document.hidden && rec) { try { rec.stop(); } catch (e) {} } });
    const emit = (arr, v) => arr.forEach(fn => { try { fn(v); } catch (e) {} });
    function nuevo() {
      const r = new SR();
      r.lang = 'es-AR'; r.continuous = true; r.interimResults = true;
      r.onresult = (e) => {
        let parcial = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const t = e.results[i][0].transcript;
          if (e.results[i].isFinal) emit(L.f, { text: t.trim() }); else parcial += t;
        }
        emit(L.p, { text: parcial });
      };
      let inicio = Date.now();
      r.onstart = () => { inicio = Date.now(); };
      r.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { quiere = false; emit(L.s, { state: 'idle', reason: 'not_granted' }); } };
      r.onend = () => {
        // Chrome/Safari cortan solos tras un silencio: reanudamos, salvo que la app esté oculta (celular bloqueado)
        // o que se corte enseguida varias veces seguidas (así no se traba en un bucle).
        const rapido = Date.now() - inicio < 1500;
        cortes = rapido ? cortes + 1 : 0;
        if (quiere && !document.hidden && cortes < 3) { setTimeout(() => { if (!quiere || document.hidden) return emit(L.s, { state: 'idle', reason: 'hidden' }); try { rec = nuevo(); rec.start(); } catch (e) { quiere = false; emit(L.s, { state: 'idle', reason: 'error' }); } }, 250); }
        else { const motivo = document.hidden ? 'hidden' : cortes >= 3 ? 'error' : 'stopped'; quiere = false; cortes = 0; emit(L.s, { state: 'idle', reason: motivo }); }
      };
      return r;
    }
    return {
      start() { quiere = true; cortes = 0; rec = nuevo(); try { rec.start(); emit(L.s, { state: 'listening' }); return Promise.resolve(); } catch (e) { quiere = false; return Promise.reject(Object.assign(new Error('No se pudo iniciar'), { code: 'dismissed' })); } },
      stop() { quiere = false; if (rec) try { rec.abort ? rec.stop() : rec.stop(); } catch (e) {} return Promise.resolve(); },
      onPartial(fn) { L.p.push(fn); }, onFinal(fn) { L.f.push(fn); }, onState(fn) { L.s.push(fn); }
    };
  }

  // ---------- descargas ----------
  const downloads = {
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
  };

  let estado = null;
  async function conIA() { if (!estado) estado = api('/api/estado').catch(() => ({})); return estado; }

  window.claude = {
    async use(name) {
      if (name === 'db') { try { await api('/api/estado'); return db; } catch (e) { return null; } }
      if (name === 'assets') return assets;
      if (name === 'sample') { const e = await conIA(); return e.ia ? sample : null; }
      if (name === 'dictation') return crearDictado();
      if (name === 'downloads') return downloads;
      if (name === 'historico') { // envío al histórico del AppSheet y PDF en Drive (historico.js)
        const e = await conIA();
        return {
          historico: !!e.historico, drive: !!e.drive,
          lista: async () => (await api('/api/historico')).docs,
          pendientes: () => api('/api/pendientes'),
          enviar: async id => (await api('/api/historico/' + id, { method: 'POST' })).envio,
          pdf: async (id, blob) => (await api('/api/pdf/' + id, { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: blob })).envio
        };
      }
      if (name === 'cotizador') {
        const e = await conIA();
        return e.cotizador ? { cotizar: body => api('/api/cotizar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) } : null;
      }
      return null;
    }
  };
})();
