// Pasa los peritajes al histórico (la planilla PERITAJE que usa el AppSheet TUTU - APP) y los PDF a Drive.
// Las dos conexiones son opcionales y arrancan apagadas:
//   Histórico: APP_TOKEN + GOOGLE_SERVICE_ACCOUNT (el JSON completo) + PERITAJES_SHEET_ID
//   Drive:     APP_TOKEN + GOOGLE_SERVICE_ACCOUNT + DRIVE_URL (el script de Google; su parte de peritajes es peritaje.gs)
// En la planilla solo se agregan filas o se completan las celdas de ese peritaje. De un auto que ya
// estaba en CALCULADOR se toca únicamente la columna PERITAR.
const crypto = require('crypto');

const TZ = 'America/Argentina/Cordoba';
const num = v => { const s = String(v ?? '').replace(/[^\d]/g, ''); return s ? Number(s) : null; };
const mayus = v => String(v ?? '').trim().toUpperCase();
const patente = v => mayus(v).replace(/[^A-Z0-9]/g, '');
// Un reingreso figura como "NOK418(1)": para reconocer el auto se ignora ese final.
const patenteBase = v => patente(mayus(v).replace(/\(\d+\)\s*$/, ''));

// ---------- celdas con tipo: así un texto que empieza con "=" o "1/2" queda como texto ----------
const serial = (y, m, d, h = 0, mi = 0, s = 0) => Date.UTC(y, m - 1, d, h, mi, s) / 864e5 + 25569;
const FECHA = { type: 'DATE', pattern: 'd/m/yyyy' }, HORA = { type: 'DATE_TIME', pattern: 'dd/mm/yyyy h:mm:ss' }, PCT = { type: 'PERCENT', pattern: '0.00%' };
const dia = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? { n: serial(+m[1], +m[2], +m[3]), f: FECHA } : null; };
function ahora() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date()).map(x => [x.type, Number(x.value)]));
  return { n: serial(p.year, p.month, p.day, p.hour, p.minute, p.second), f: HORA };
}
function celda(v) {
  if (v === null || v === undefined || v === '') return {};
  if (typeof v === 'object') return { userEnteredValue: { numberValue: v.n }, userEnteredFormat: { numberFormat: v.f } };
  if (typeof v === 'number') return { userEnteredValue: { numberValue: v } };
  if (typeof v === 'boolean') return { userEnteredValue: { boolValue: v } };
  return { userEnteredValue: { stringValue: String(v) } };
}

// ---------- del peritaje de la app a las columnas del histórico ----------
const MECANICA = new Set(['motor', 'tren_inferior', 'electrico', 'escaner', 'otro']);
const rubro = h => h.zona === 'neumaticos' ? 'cub' : MECANICA.has(h.zona) ? 'mec' : 'est';
const DICTAMEN = { apto: 'Apto para toma', reventa: 'Reventa', rep: 'Reventa', no: 'No se recomienda toma' };

const autoTexto = p => mayus([p.v.modelo, p.v.version].filter(Boolean).join(' '));
function nombrePdf(p) {
  const auto = [p.v.marca, p.v.modelo, p.v.version, p.v.anio].filter(Boolean).join(' ');
  return mayus([patente(p.v.dominio), auto].filter(Boolean).join(' - ')).replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').slice(0, 150) + '.pdf';
}
function filaAuto(p, peritar) {
  const quien = p.vendedor || p.perito;
  return {
    FECHA: dia(p.cita || p.fecha), VEHICULO: autoTexto(p), DOMINIO: patente(p.v.dominio), KM: num(p.v.km), 'AÑO': num(p.v.anio), COLOR: mayus(p.v.color), MARCA: mayus(p.v.marca),
    'DE QUIEN ES?': p.cli.nombre, RESPONSABLE: p.vendedor || '', OBSERVACIONES: [p.cli.tel && 'Tel: ' + p.cli.tel, p.nota].filter(Boolean).join(' - '),
    ESTADO: 'PENDIENTE', PERITAR: peritar, 'MONEDA OPERACION': 'ARS', 'NRO CHASIS': mayus(p.v.vin), PROPIETARIO: 'EXTERNO',
    USUARIO: quien, HORA: ahora(), USUARIO_CARGA_INICIAL: quien, HORA_CARGA_INICIAL: ahora()
  };
}
function filaPendiente(p, clave, dominio) {
  const quien = p.vendedor || p.perito;
  return { ID_ARREGLOS: clave, FECHA: dia(p.cita || p.fecha), DOMINIO: dominio, VEHICULO: autoTexto(p), PRESUPUESTO_FINAL: 0, ESTADO: 'POR PERITAR', USUARIO: quien, HORA: ahora(), USUARIO_CARGA_INICIAL: quien, HORA_CARGA_INICIAL: ahora(), KILOMETROS: String(num(p.v.km) ?? '') };
}
function celdasPeritado(p) {
  const r = { mec: { t: [], n: 0 }, est: { t: [], n: 0 }, cub: { t: [], n: 0 } };
  for (const h of p.h.filter(x => x.ok === true)) {
    const x = r[rubro(h)]; x.n += Number(h.costo) || 0;
    x.t.push([h.desc, h.accion].filter(Boolean).join(': ') || h.tipo || h.zona);
  }
  const lineas = x => x.t.join('\n');
  return {
    FECHA: dia(p.fecha), MECANICA: lineas(r.mec) || 'Sin novedad', TOTAL_MECANICA: r.mec.n || null, ESTETICA: lineas(r.est) || 'Sin novedad', TOTAL_ESTETICA: r.est.n || null,
    TOTAL_CUBIERTAS: r.cub.n || null, OBSERVACION_CUBIERTAS: lineas(r.cub), PRESUPUESTO_FINAL: r.mec.n + r.est.n + r.cub.n, ESTADO: 'PERITADO',
    OBSERVACIONES: [DICTAMEN[p.veredicto] && 'Dictamen: ' + DICTAMEN[p.veredicto], p.conclusion].filter(Boolean).join('\n'),
    'RECOMIENDA _TOMA': p.veredicto !== 'no', USUARIO: p.perito, HORA: ahora(), KILOMETROS: String(num(p.v.km) ?? '')
  };
}

// ---------- cuenta de servicio de Google ----------
const AUD_SCRIPT = 'https://tutu-apps.tutuautomotores.com'; // identifica al script de Google compartido (mail y PDF)
// pedido: { scope } → permiso para la planilla · { target_audience } → identidad firmada para el script
function credencial(cuenta, base, pedido) {
  let tok = null;
  return async () => {
    if (tok && tok.exp > Date.now() + 60e3) return tok.v;
    const now = Math.floor(Date.now() / 1000), b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    const s = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ iss: cuenta.client_email, ...pedido, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
    const firma = crypto.createSign('RSA-SHA256').update(s).sign(cuenta.private_key, 'base64url');
    const r = await fetch((base || 'https://oauth2.googleapis.com') + '/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: s + '.' + firma }), signal: AbortSignal.timeout(30e3) });
    const j = await r.json().catch(() => ({})), v = pedido.target_audience ? j.id_token : j.access_token;
    if (!v) throw new Error('Google no aceptó la cuenta de servicio');
    tok = { v, exp: Date.now() + (j.expires_in || 3600) * 1000 }; return v;
  };
}

// ---------- planilla de Google ----------
function planilla(token, id, base) {
  let hojas = null;
  async function pedir(ruta, body) {
    const r = await fetch(`${base || 'https://sheets.googleapis.com'}/v4/spreadsheets/${encodeURIComponent(id)}${ruta}`, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + await token(), 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60e3) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 403 || r.status === 404) throw new Error('La planilla del histórico no está compartida como Editor con la cuenta de servicio');
    if (!r.ok) throw new Error('Google Sheets: ' + (j.error?.message || r.status));
    return j;
  }
  return {
    // { col: nombre→posición, filas: [{ i, get(nombre) }] }; i es la fila real, contando desde 0
    async leer(hoja) {
      if (!hojas) hojas = Object.fromEntries((await pedir('?fields=sheets.properties(sheetId,title)')).sheets.map(s => [s.properties.title, s.properties.sheetId]));
      if (hojas[hoja] === undefined) throw new Error(`La planilla no tiene la pestaña ${hoja}`);
      const [cab = [], ...resto] = (await pedir(`/values/${encodeURIComponent(`'${hoja}'`)}?valueRenderOption=UNFORMATTED_VALUE`)).values || [];
      const col = Object.fromEntries(cab.map((c, i) => [String(c).trim(), i]));
      return { hoja, col, ancho: cab.length, filas: resto.map((f, k) => ({ i: k + 1, get: c => f[col[c]] ?? '' })) };
    },
    agregar(t, datos) {
      const valores = Array.from({ length: t.ancho }, () => ({}));
      for (const [c, v] of Object.entries(datos)) if (t.col[c] !== undefined) valores[t.col[c]] = celda(v);
      return pedir(':batchUpdate', { requests: [{ appendCells: { sheetId: hojas[t.hoja], rows: [{ values: valores }], fields: 'userEnteredValue,userEnteredFormat.numberFormat' } }] });
    },
    completar(t, fila, datos) {
      const requests = Object.entries(datos).filter(([c]) => t.col[c] !== undefined).map(([c, v]) => {
        const x = celda(v);
        return { updateCells: { start: { sheetId: hojas[t.hoja], rowIndex: fila.i, columnIndex: t.col[c] }, rows: [{ values: [x] }], fields: 'userEnteredValue' + (x.userEnteredFormat ? ',userEnteredFormat.numberFormat' : '') } };
      });
      return pedir(':batchUpdate', { requests });
    }
  };
}

module.exports = function crearHistorico({ store, env = process.env }) {
  let cuenta = null;
  if (env.GOOGLE_SERVICE_ACCOUNT) { try { cuenta = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT); } catch (e) { console.error('[historico] GOOGLE_SERVICE_ACCOUNT no es un JSON válido'); } }
  // Sin APP_TOKEN la página es pública: no se la deja escribir en datos reales.
  const hoja = env.APP_TOKEN && cuenta && env.PERITAJES_SHEET_ID ? planilla(credencial(cuenta, env.GOOGLE_TOKEN_BASE, { scope: 'https://www.googleapis.com/auth/spreadsheets' }), env.PERITAJES_SHEET_ID, env.GOOGLE_SHEETS_BASE) : null;
  const drive = env.APP_TOKEN && cuenta && env.DRIVE_URL ? { url: env.DRIVE_URL, token: credencial(cuenta, env.GOOGLE_TOKEN_BASE, { target_audience: AUD_SCRIPT }) } : null;

  const ruta = id => 'historico/' + id;
  const meta = async id => (await store.getDoc(ruta(id))) || { id };
  const guardar = m => store.setDoc(ruta(m.id), 'historico', m);
  const pedido = async id => { const p = await store.getDoc('peritajes/' + id); if (!p) throw Object.assign(new Error('Ese peritaje no existe'), { status: 404 }); return p; };

  // De a uno: dos envíos a la vez no pueden duplicar filas.
  let cola = Promise.resolve();
  const enOrden = f => { const r = cola.then(f, f); cola = r.catch(() => {}); return r; };

  async function pasar(p, m) {
    if (!patente(p.v.dominio)) throw new Error('Falta la patente del auto');
    const listo = p.estado === 'terminado', peritar = listo ? 'PERITADO' : 'POR PERITAR';
    const autos = await hoja.leer('CALCULADOR'), base = patenteBase(p.v.dominio);
    // Si el auto reingresó hay varias filas: la última es la vigente.
    const auto = m.dominio ? autos.filas.findLast(f => f.get('DOMINIO') === m.dominio) : autos.filas.findLast(f => patenteBase(f.get('DOMINIO')) === base);
    if (!auto) { await hoja.agregar(autos, filaAuto(p, peritar)); m.dominio = patente(p.v.dominio); }
    else { m.dominio = auto.get('DOMINIO'); if (!m.fila && !m.clave) m.yaEstaba = auto.get('ESTADO') || 'sin estado'; if (auto.get('PERITAR') !== peritar) await hoja.completar(autos, auto, { PERITAR: peritar }); }
    await guardar(m);

    const t = await hoja.leer('PERITAJE');
    let fila = m.clave && t.filas.find(f => f.get('ID_ARREGLOS') === m.clave);
    // Si alguien ya lo había dejado pendiente desde el AppSheet, se usa esa fila.
    if (!fila) fila = t.filas.findLast(f => f.get('DOMINIO') === m.dominio && f.get('ESTADO') === 'POR PERITAR');
    m.clave = fila ? fila.get('ID_ARREGLOS') : m.clave || crypto.randomBytes(4).toString('hex');
    await guardar(m);
    const datos = { ...(listo ? celdasPeritado(p) : {}), ...(m.pdf ? { PDF: m.pdf.url } : {}) };
    if (!fila) await hoja.agregar(t, { ...filaPendiente(p, m.clave, m.dominio), ...datos });
    else if (listo) await hoja.completar(t, fila, datos);
  }

  return {
    estado: () => ({ historico: !!hoja, drive: !!drive }),
    lista: () => store.listCol('historico'),
    // Se puede repetir: completa la misma fila, no crea otra.
    enviar: id => enOrden(async () => {
      const p = await pedido(id), m = await meta(id);
      if (!hoja || !['pendiente', 'terminado'].includes(p.estado)) return m;
      try { await pasar(p, m); Object.assign(m, { fila: p.estado, enviado: p.actualizado, error: '' }); }
      catch (e) { console.error('[historico]', id, e.message); m.error = e.message.slice(0, 200); }
      await guardar(m); return m;
    }),
    subirPdf: (id, buf) => enOrden(async () => {
      if (!drive) throw Object.assign(new Error('Falta configurar el Drive'), { status: 503 });
      if (buf.subarray(0, 5).toString() !== '%PDF-') throw Object.assign(new Error('El archivo no es un PDF'), { status: 400 });
      const p = await pedido(id), m = await meta(id);
      try {
        const r = await fetch(drive.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accion: 'peritaje', token: await drive.token(), filename: nombrePdf(p), reemplaza: m.pdf?.id || '', dataB64: buf.toString('base64') }), signal: AbortSignal.timeout(120e3) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok || !/^https:\/\/drive\.google\.com\//.test(j.url || '')) throw new Error(j.error || 'Drive no pudo guardar el PDF');
        m.pdf = { id: j.id, url: j.url, de: p.actualizado }; m.errorPdf = '';
      } catch (e) { console.error('[drive]', id, e.message); m.errorPdf = e.message.slice(0, 200); }
      await guardar(m); return m;
    })
  };
};
