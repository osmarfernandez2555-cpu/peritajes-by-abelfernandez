// Peritajes by Abel Fernández — servidor para Railway
// Guarda peritajes y fotos (PostgreSQL, o archivos si no hay base) y conecta la IA de Claude.
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const APP_TOKEN = process.env.APP_TOKEN || '';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6';
// Si está GEMINI_API_KEY se usa Gemini; si no, Claude de Anthropic.
const IA = GEMINI_API_KEY ? 'gemini' : ANTHROPIC_API_KEY ? 'anthropic' : '';
const MODELO = IA === 'gemini' ? GEMINI_MODEL : ANTHROPIC_MODEL;
const COTIZADOR_URL = (process.env.COTIZADOR_URL || 'https://calculador-de-toma-production.up.railway.app').replace(/\/+$/, '');
const COTIZADOR_TOKEN = process.env.COTIZADOR_TOKEN || '';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');

// ===================== almacenamiento =====================
let pool = null;
const store = {};

if (process.env.DATABASE_URL) {
  const { Pool } = require('pg');
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: /localhost|127\.0\.0\.1|railway\.internal/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false }
  });
  store.init = async () => {
    await pool.query(`CREATE TABLE IF NOT EXISTS per_docs (path TEXT PRIMARY KEY, col TEXT NOT NULL, data JSONB NOT NULL, actualizado BIGINT NOT NULL)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS per_docs_col ON per_docs (col)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS per_fotos (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BYTEA NOT NULL, creado BIGINT NOT NULL)`);
  };
  store.getDoc = async p => (await pool.query('SELECT data FROM per_docs WHERE path=$1', [p])).rows[0]?.data ?? null;
  store.setDoc = async (p, col, data) => pool.query(
    `INSERT INTO per_docs (path,col,data,actualizado) VALUES ($1,$2,$3,$4)
     ON CONFLICT (path) DO UPDATE SET data=EXCLUDED.data, actualizado=EXCLUDED.actualizado`, [p, col, data, Date.now()]);
  store.delDoc = async p => pool.query('DELETE FROM per_docs WHERE path=$1', [p]);
  store.listCol = async col => (await pool.query('SELECT data FROM per_docs WHERE col=$1 ORDER BY actualizado DESC', [col])).rows.map(r => r.data);
  store.putFoto = async (id, mime, buf) => pool.query('INSERT INTO per_fotos (id,mime,data,creado) VALUES ($1,$2,$3,$4)', [id, mime, buf, Date.now()]);
  store.getFoto = async id => (await pool.query('SELECT mime,data FROM per_fotos WHERE id=$1', [id])).rows[0] || null;
  store.delFoto = async id => pool.query('DELETE FROM per_fotos WHERE id=$1', [id]);
} else {
  // Sin base de datos: archivos en DATA_DIR (en Railway conviene un Volume montado ahí).
  const dDocs = path.join(DATA_DIR, 'docs'), dFotos = path.join(DATA_DIR, 'fotos');
  const f = p => path.join(dDocs, encodeURIComponent(p) + '.json');
  store.init = async () => { fs.mkdirSync(dDocs, { recursive: true }); fs.mkdirSync(dFotos, { recursive: true }); };
  store.getDoc = async p => { try { return JSON.parse(fs.readFileSync(f(p), 'utf8')).data; } catch (e) { return null; } };
  store.setDoc = async (p, col, data) => fs.writeFileSync(f(p), JSON.stringify({ col, data, actualizado: Date.now() }));
  store.delDoc = async p => { try { fs.unlinkSync(f(p)); } catch (e) {} };
  store.listCol = async col => fs.readdirSync(dDocs).map(n => { try { return JSON.parse(fs.readFileSync(path.join(dDocs, n), 'utf8')); } catch (e) { return null; } })
    .filter(x => x && x.col === col).sort((a, b) => b.actualizado - a.actualizado).map(x => x.data);
  store.putFoto = async (id, mime, buf) => { fs.writeFileSync(path.join(dFotos, id), buf); fs.writeFileSync(path.join(dFotos, id + '.mime'), mime); };
  store.getFoto = async id => { try { return { data: fs.readFileSync(path.join(dFotos, id)), mime: fs.readFileSync(path.join(dFotos, id + '.mime'), 'utf8') }; } catch (e) { return null; } };
  store.delFoto = async id => { for (const f of [id, id + '.mime']) { try { fs.unlinkSync(path.join(dFotos, f)); } catch (e) {} } };
}

const script = require('./script-google.js');
const historico = require('./historico.js')({ store, script, conClave: !!APP_TOKEN,
  panelUrl: (process.env.PANEL_URL || 'https://tutu-appshet-production.up.railway.app').replace(/\/+$/, '') });

// Solo se permiten estas colecciones y rutas simples (ej.: peritajes/abc123, config/precios)
const COLS = new Set(['peritajes', 'config']);
const rutaValida = p => /^[a-z]+\/[A-Za-z0-9_-]{1,64}$/.test(p) && COLS.has(p.split('/')[0]);

// ===================== app =====================
const app = express();
app.disable('x-powered-by');
// Entrar con el mail, con los usuarios de los accesos de TUTU: deja en req.persona a quien entró.
require('./usuarios.js')({ app, web: 'peritajes' });
// Es la única forma de entrar. SOLO_MAIL=0 en Railway vuelve a aceptar la clave común de cada equipo (APP_TOKEN).
const SOLO_MAIL = process.env.SOLO_MAIL !== '0';

const auth = (req, res, next) => {
  if (!APP_TOKEN || req.persona) return next();
  if (!SOLO_MAIL && req.get('x-api-key') === APP_TOKEN) return next();
  res.status(401).json({ ok: false, error: 'Entrá con tu mail', code: 'token', soloMail: SOLO_MAIL });
};
app.get('/api/yo', auth, (req, res) => res.json({ ok: true, persona: req.persona ? { nombre: req.persona.nombre, usuario: req.persona.usuario, paneles: req.persona.paneles || [], vendedor: req.persona.vendedor || '' } : null }));
// Quién cargó y quién cambió último cada peritaje: lo pone el servidor, no el navegador.
const conQuien = (req, nuevo, prev) => {
  const yo = req.persona ? { nombre: req.persona.nombre, usuario: req.persona.usuario, t: Date.now() } : null;
  return { ...nuevo, cargo: prev ? prev.cargo || null : yo, ultimo: yo || (prev && prev.ultimo) || null };
};
const h = fn => async (req, res) => {
  try { res.json({ ok: true, ...(await fn(req, res)) }); }
  catch (e) { console.error('[api]', req.method, req.path, e.message); res.status(e.status || 500).json({ ok: false, error: e.message }); }
};
const err = (m, status = 400) => Object.assign(new Error(m), { status });

app.get('/api/estado', auth, h(async () => ({ cotizador: !!COTIZADOR_URL, ia: !!IA, proveedor: IA || null, modelo: IA ? MODELO : null, ...historico.estado(), base: pool ? 'postgres' : 'archivos' })));

app.get('/api/col/:col', auth, h(async req => {
  if (!COLS.has(req.params.col)) throw err('Colección no permitida');
  return { docs: await store.listCol(req.params.col) };
}));
app.get('/api/doc/:col/:id', auth, h(async req => {
  const p = req.params.col + '/' + req.params.id; if (!rutaValida(p)) throw err('Ruta no permitida');
  const data = await store.getDoc(p); return { exists: data != null, data };
}));
app.put('/api/doc/:col/:id', auth, express.json({ limit: '5mb' }), h(async req => {
  const p = req.params.col + '/' + req.params.id; if (!rutaValida(p)) throw err('Ruta no permitida');
  if (!req.body || typeof req.body !== 'object') throw err('Datos vacíos');
  await store.setDoc(p, req.params.col, req.params.col === 'peritajes' ? conQuien(req, req.body, await store.getDoc(p)) : req.body); return {};
}));
app.delete('/api/doc/:col/:id', auth, h(async req => {
  const p = req.params.col + '/' + req.params.id; if (!rutaValida(p)) throw err('Ruta no permitida');
  await store.delDoc(p); return {};
}));

// Sin clave y sin datos: solo dice si la planilla del AppSheet responde y cuántos autos hay por peritar.
app.get('/api/salud', h(async () => { const { lista } = await historico.pendientes(); return { porPeritar: lista.filter(x => !x.anterior).length, anteriores: lista.filter(x => x.anterior).length }; }));

// El script de Google busca acá cada pedido. Sin clave: el código es al azar y sirve una sola vez.
app.get('/api/script/:id', script.entregar);

// Planilla del AppSheet, panel de TUTU y PDF en Drive: ver historico.js
const idPeritaje = req => { if (!rutaValida('peritajes/' + req.params.id)) throw err('Ruta no permitida'); return req.params.id; };
app.get('/api/historico', auth, h(async () => ({ docs: await historico.lista() })));
app.get('/api/pendientes', auth, h(() => historico.pendientes()));
app.post('/api/historico/:id', auth, h(async req => ({ envio: await historico.enviar(idPeritaje(req)) })));
app.post('/api/pdf/:id', auth, express.raw({ type: 'application/pdf', limit: '35mb' }), h(async req => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw err('PDF vacío');
  return { envio: await historico.subirPdf(idPeritaje(req), req.body) };
}));

// Fotos: se suben como imagen y se ven en /_blob/:id (el id es aleatorio y largo)
app.post('/api/fotos', auth, express.raw({ type: 'image/*', limit: '20mb' }), h(async req => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw err('Foto vacía');
  const mime = /^image\/(jpeg|png|webp|gif)$/.test(req.get('content-type')) ? req.get('content-type') : 'image/jpeg';
  const id = crypto.randomBytes(16).toString('hex');
  await store.putFoto(id, mime, req.body);
  return { id };
}));
app.delete('/api/fotos/:id', auth, h(async req => {
  if (!/^[a-f0-9]{32}$/.test(req.params.id)) throw err('Foto inválida');
  await store.delFoto(req.params.id); return {};
}));
app.get('/_blob/:id', async (req, res) => {
  if (!/^[a-f0-9]{32}$/.test(req.params.id)) return res.status(404).end();
  const f = await store.getFoto(req.params.id).catch(() => null);
  if (!f) return res.status(404).end();
  res.set('Content-Type', f.mime).set('Cache-Control', 'private, max-age=31536000, immutable').send(f.data);
});

// IA: análisis de fotos, ordenar el dictado y redactar la conclusión
async function gemini(prompt, images, json, modelo = GEMINI_MODEL) {
  const parts = images.slice(0, 5).map(im => ({ inline_data: { mime_type: im.mime || 'image/jpeg', data: im.b64 } }));
  parts.push({ text: prompt });
  const body = { contents: [{ role: 'user', parts }], generationConfig: { maxOutputTokens: 4096, temperature: 0.2, ...(json ? { responseMimeType: 'application/json' } : {}) } };
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
    method: 'POST', headers: { 'x-goog-api-key': GEMINI_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    console.error('[ia gemini]', modelo, r.status, JSON.stringify(j).slice(0, 400));
    // Si el modelo no existe para esta clave, probamos con el alias "último Flash"
    if (r.status === 404 && modelo !== 'gemini-flash-latest') return gemini(prompt, images, json, 'gemini-flash-latest');
    if (r.status === 429) throw err('La IA está ocupada o se llegó al límite de Gemini, probá en un minuto', 429);
    if (r.status === 400 && /API key/i.test(j.error?.message || '')) throw err('La GEMINI_API_KEY no es válida', 502);
    throw err(j.error?.message || 'Error de Gemini', 502);
  }
  const c = j.candidates?.[0];
  if (!c) throw err('Gemini no respondió' + (j.promptFeedback?.blockReason ? ' (bloqueado: ' + j.promptFeedback.blockReason + ')' : ''), 502);
  return (c.content?.parts || []).filter(p => p.text && !p.thought).map(p => p.text).join('');
}
async function anthropic(prompt, images) {
  const content = images.slice(0, 5).map(im => ({ type: 'image', source: { type: 'base64', media_type: im.mime || 'image/jpeg', data: im.b64 } }));
  content.push({ type: 'text', text: prompt });
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: ANTHROPIC_MODEL, max_tokens: 2500, messages: [{ role: 'user', content }] })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    console.error('[ia anthropic]', r.status, JSON.stringify(j).slice(0, 400));
    throw err(r.status === 429 ? 'La IA está ocupada, probá en un minuto' : (j.error?.message || 'Error de la IA'), r.status === 429 ? 429 : 502);
  }
  return (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
}
app.post('/api/ia', auth, express.json({ limit: '40mb' }), h(async req => {
  if (!IA) throw err('Falta GEMINI_API_KEY en Railway', 503);
  const { prompt, images = [], json } = req.body || {};
  if (!prompt) throw err('Falta el texto');
  const texto = prompt + (json ? '\n\nRespondé únicamente con el JSON, sin texto antes ni después.' : '');
  return { text: IA === 'gemini' ? await gemini(texto, images, json) : await anthropic(texto, images) };
}));

// Cotizador InfoAuto: el servidor le pide el precio al cotizador de toma (calculador-de-toma)
async function pedirCotizador(body) {
  const r = await fetch(COTIZADOR_URL + '/api/cotizar', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(COTIZADOR_TOKEN ? { 'x-api-key': COTIZADOR_TOKEN } : {}) },
    body: JSON.stringify(body)
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 || j.necesitaToken) throw err('El cotizador pide clave: cargá COTIZADOR_TOKEN en Railway con el APP_TOKEN del cotizador', 502);
  return { status: r.status, j };
}
app.post('/api/cotizar', auth, express.json(), h(async req => {
  const b = req.body || {};
  const km = Number(b.km) || 0, anio = Number(b.anio) || null;
  if (b.codia) {
    const { j } = await pedirCotizador({ codia: String(b.codia), anio, km, gastarConsulta: !!b.gastarConsulta });
    if (j.ok === false) throw err(j.error || 'Error del cotizador', 502);
    return j;
  }
  if (!b.modelo || !anio) throw err('Cargá marca, modelo y año en el paso Auto');
  // Probamos con marca + modelo + versión; si no encuentra, sin marca, y por último solo modelo
  const intentos = [
    [b.marca, b.modelo, b.version, anio],
    [b.modelo, b.version, anio],
    [b.marca, b.modelo, anio],
    [b.modelo, anio]
  ].map(x => x.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim());
  let ultimo = null;
  for (const q of [...new Set(intentos)]) {
    const { status, j } = await pedirCotizador({ q, km, anio, gastarConsulta: !!b.gastarConsulta });
    if (j.ok !== false) return { ...j, q };
    ultimo = j.error;
    if (status !== 404 && !/No encontr/i.test(j.error || '')) throw err(j.error || 'Error del cotizador', 502);
  }
  throw err(ultimo || 'No encontré ese auto en InfoAuto', 404);
}));

app.use(express.static(path.join(__dirname, 'public')));

store.init()
  .then(() => app.listen(PORT, () => console.log(`Peritajes escuchando en :${PORT} · base: ${pool ? 'postgres' : 'archivos'} · IA: ${IA ? IA + ' ' + MODELO : 'sin clave'}`)))
  .catch(e => { console.error('[inicio] No se pudo preparar la base:', e.message); process.exit(1); });
