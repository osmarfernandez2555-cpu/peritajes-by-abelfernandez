// Pasa los peritajes al histórico (la planilla PERITAJE que usa el AppSheet TUTU - APP) y los PDF a Drive.
// Apagado hasta que estén APP_TOKEN y SCRIPT_GOOGLE_URL (el script de Google "TUTU - Apps").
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

// ---------- planilla de Google (la escribe el script de Google, ver script-google.js) ----------
const CLAVE = { CALCULADOR: 'DOMINIO', PERITAJE: 'ID_ARREGLOS' };
const letra = i => (i > 25 ? letra(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26);
const rango = (hoja, resto = '') => encodeURIComponent(`'${hoja}'${resto}`).replace(/'/g, '%27');
function planilla(script) {
  let hojas = null;
  const pedir = async (ruta, cuerpo) => (await script.pedir('planilla', { ruta, cuerpo })).datos;
  return {
    // { col: nombre→posición, filas: [{ i, get(nombre) }] }; i es la fila real, contando desde 0
    async leer(hoja) {
      if (!hojas) hojas = Object.fromEntries((await pedir('?fields=sheets.properties(sheetId,title)')).sheets.map(s => [s.properties.title, s.properties.sheetId]));
      if (hojas[hoja] === undefined) throw new Error(`La planilla no tiene la pestaña ${hoja}`);
      const [cab = [], ...resto] = (await pedir(`/values/${rango(hoja)}?valueRenderOption=UNFORMATTED_VALUE`)).values || [];
      const col = Object.fromEntries(cab.map((c, i) => [String(c).trim(), i]));
      return { hoja, col, ancho: cab.length, filas: resto.map((f, k) => ({ i: k + 1, get: c => f[col[c]] ?? '' })) };
    },
    agregar(t, datos) {
      const valores = Array.from({ length: t.ancho }, () => ({}));
      for (const [c, v] of Object.entries(datos)) if (t.col[c] !== undefined) valores[t.col[c]] = celda(v);
      return pedir(':batchUpdate', { requests: [{ appendCells: { sheetId: hojas[t.hoja], rows: [{ values: valores }], fields: 'userEnteredValue,userEnteredFormat.numberFormat' } }] });
    },
    async completar(t, fila, datos) {
      // El AppSheet escribe a la vez: si la fila se movió desde que se leyó, no se toca nada.
      const c = CLAVE[t.hoja], v = (await pedir(`/values/${rango(t.hoja, `!${letra(t.col[c])}${fila.i + 1}`)}?valueRenderOption=UNFORMATTED_VALUE`)).values;
      if ((v?.[0]?.[0] ?? '') !== fila.get(c)) throw new Error('La planilla cambió mientras se enviaba. Volvé a enviarlo.');
      const requests = Object.entries(datos).filter(([c]) => t.col[c] !== undefined).map(([c, v]) => {
        const x = celda(v);
        return { updateCells: { start: { sheetId: hojas[t.hoja], rowIndex: fila.i, columnIndex: t.col[c] }, rows: [{ values: [x] }], fields: 'userEnteredValue' + (x.userEnteredFormat ? ',userEnteredFormat.numberFormat' : '') } };
      });
      return pedir(':batchUpdate', { requests });
    }
  };
}

module.exports = function crearHistorico({ store, script, conClave }) {
  // Sin APP_TOKEN la página es pública: no se la deja escribir en datos reales.
  const activo = conClave && script.configurado(), hoja = planilla(script);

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
    estado: () => ({ historico: activo, drive: activo }),
    lista: () => store.listCol('historico'),
    // Se puede repetir: completa la misma fila, no crea otra.
    enviar: id => enOrden(async () => {
      const p = await pedido(id), m = await meta(id);
      if (!activo || !['pendiente', 'terminado'].includes(p.estado)) return m;
      try { await pasar(p, m); Object.assign(m, { fila: p.estado, enviado: p.actualizado, error: '' }); }
      catch (e) { console.error('[historico]', id, e.message); m.error = e.message.slice(0, 200); }
      await guardar(m); return m;
    }),
    subirPdf: (id, buf) => enOrden(async () => {
      if (!activo) throw Object.assign(new Error('Falta configurar el Drive'), { status: 503 });
      if (buf.subarray(0, 5).toString() !== '%PDF-') throw Object.assign(new Error('El archivo no es un PDF'), { status: 400 });
      const p = await pedido(id), m = await meta(id);
      try {
        const j = await script.pedir('peritaje', { filename: nombrePdf(p), reemplaza: m.pdf?.id || '', dataB64: buf.toString('base64') });
        if (!/^https:\/\/drive\.google\.com\//.test(j.url || '')) throw new Error('Drive no pudo guardar el PDF');
        m.pdf = { id: j.id, url: j.url, de: p.actualizado }; m.errorPdf = '';
      } catch (e) { console.error('[drive]', id, e.message); m.errorPdf = e.message.slice(0, 200); }
      await guardar(m); return m;
    })
  };
};
