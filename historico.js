// Pasa los peritajes a la planilla del AppSheet rosa (TUTU - APP), al panel de TUTU y los PDF a Drive.
// Primero la planilla, que es la base; después el panel, con las mismas claves (DOMINIO e ID_ARREGLOS), así su copia automática no duplica.
// En la planilla solo se agregan filas o se completan las celdas de ese peritaje. De un auto que ya estaba se toca únicamente PERITAR.
// También trae de ahí los autos que están por peritar, para que le aparezcan al perito.
// Apagado sin APP_TOKEN o sin SCRIPT_GOOGLE_URL (el script de Google "TUTU - Apps").
const crypto = require('crypto');

const TZ = 'America/Argentina/Cordoba';
const num = v => { const s = String(v ?? '').replace(/[^\d]/g, ''); return s ? Number(s) : null; };
const mayus = v => String(v ?? '').trim().toUpperCase();
const patente = v => mayus(v).replace(/[^A-Z0-9]/g, '');
// Un reingreso figura como "NOK418(1)": para reconocer el auto se ignora ese final.
const patenteBase = v => patente(mayus(v).replace(/\(\d+\)\s*$/, ''));
const dia = iso => /^\d{4}-\d{2}-\d{2}/.test(iso || '') ? iso.slice(0, 10) : '';

// ---------- celdas con tipo: así un texto que empieza con "=" o "1/2" queda como texto ----------
const serial = (y, m, d, h = 0, mi = 0, s = 0) => Date.UTC(y, m - 1, d, h, mi, s) / 864e5 + 25569;
const FECHA = { type: 'DATE', pattern: 'd/m/yyyy' }, HORA = { type: 'DATE_TIME', pattern: 'dd/mm/yyyy h:mm:ss' };
const fechaCelda = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? { n: serial(+m[1], +m[2], +m[3]), f: FECHA } : null; };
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
// Trabajos que el perito contesta con sí o no: cada uno va en su columna y no suma en mecánica ni en estética.
// Los que tienen "obs" no están en la planilla del AppSheet: ahí quedan escritos en OBSERVACIONES.
const TRABAJOS = {
  parabrisas: { si: 'PARABRISAS', total: 'MONTO_PARABRISAS', obs: 'Cambiar parabrisas' },
  service: { si: 'SERVICE', total: 'MONTO_SERVICE', obs: 'Hacer service' },
  pulido: { si: 'PULIDO', total: 'MONTO_PULIDO', obs: 'Pulido, abrillantado y limpieza de interior' },
  correa: { si: 'CORREA', total: 'MONTO_CORREA', obs: 'Cambio de correa (a presupuestar)' },
  itv: { si: 'ITV', total: 'MONTO_ITV', obs: 'ITV' }
};
const rubro = h => {
  if (TRABAJOS[h.fijo]) return h.fijo;
  if (h.fijo === 'llave') return 'lla';
  if (h.fijo === 'cubiertas' || h.zona === 'neumaticos') return 'cub';
  if (MECANICA.has(h.zona)) return h.ck === 'bateria' || /bater[ií]a/i.test([h.desc, h.accion].join(' ')) ? 'bat' : 'mec';
  return 'est';
};
const plata = n => '$' + Number(n || 0).toLocaleString('es-AR');
const pct = v => v === '' || v === null || v === undefined || !(+v >= 0 && +v <= 100) ? null : +v / 100;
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
    ESTADO: 'PENDIENTE', PERITAR: peritar, FECHA_PERITAJE: dia(p.cita || p.fecha), 'MONEDA OPERACION': 'ARS', 'NRO CHASIS': mayus(p.v.vin), PROPIETARIO: 'EXTERNO',
    USUARIO: quien, USUARIO_CARGA_INICIAL: quien
  };
}
function filaPendiente(p) {
  return { FECHA: dia(p.cita || p.fecha), VEHICULO: autoTexto(p), ESTADO: 'POR PERITAR', USUARIO: p.vendedor || p.perito, KILOMETROS: num(p.v.km) };
}
const hecho = (p, k) => p.h.some(h => h.fijo === k && h.ok === true);
function celdasPeritado(p) {
  const r = Object.fromEntries(['mec', 'est', 'cub', 'bat', 'lla', ...Object.keys(TRABAJOS)].map(k => [k, { t: [], n: 0 }])), med = p.med || {}, no = p.trab || {};
  for (const h of p.h.filter(x => x.ok === true)) {
    const x = r[rubro(h)]; x.n += Number(h.costo) || 0;
    x.t.push([h.desc, h.accion].filter(Boolean).join(': ') || h.tipo || h.zona);
  }
  const lineas = x => x.t.join('\n');
  return {
    FECHA: dia(p.fecha), MECANICA: lineas(r.mec) || 'Sin novedad', TOTAL_MECANICA: r.mec.n || null, ESTETICA: lineas(r.est) || 'Sin novedad', TOTAL_ESTETICA: r.est.n || null,
    TOTAL_CUBIERTAS: r.cub.n || null, OBSERVACION_CUBIERTAS: lineas(r.cub), 'CUBIERTAS%_DELANTERAS': pct(med.del), 'CUBIERTAS%_TRASERAS': pct(med.tras),
    TOTAL_BATERIA: r.bat.n || null, OBSERVACION_BATERIA: lineas(r.bat),
    // Lo que no se contestó no se manda: así no borra lo que ya esté cargado.
    ...(r.cub.t.length ? { CAMBIAR_CUBIERTAS: hecho(p, 'cubiertas') ? 'SI' : 'NO' } : no.cubiertas === 'NO' ? { CAMBIAR_CUBIERTAS: 'NO' } : {}),
    // DUPLICADO_LLAVE dice si el auto ya lo tiene, como en el AppSheet: hay que hacerlo = NO, con su costo.
    ...(hecho(p, 'llave') ? { DUPLICADO_LLAVE: 'NO', MONTO_DUPLICADO_LLAVE: r.lla.n || null } : no.llave === 'NO' ? { DUPLICADO_LLAVE: 'SI', MONTO_DUPLICADO_LLAVE: null } : {}),
    ...Object.fromEntries(Object.entries(TRABAJOS).flatMap(([k, t]) => hecho(p, k) ? [[t.si, 'SI'], [t.total, r[k].n || null]] : no[k] === 'NO' ? [[t.si, 'NO'], [t.total, null]] : [])),
    PRESUPUESTO_FINAL: Object.values(r).reduce((a, x) => a + x.n, 0), ESTADO: 'PERITADO',
    OBSERVACIONES: [DICTAMEN[p.veredicto] && 'Dictamen: ' + DICTAMEN[p.veredicto], p.conclusion, ...Object.entries(TRABAJOS).filter(([k]) => hecho(p, k)).map(([k, t]) => `${t.obs}: ${r[k].n ? plata(r[k].n) : 'sin costo cargado'}`)].filter(Boolean).join('\n'),
    'RECOMIENDA _TOMA': p.veredicto !== 'no' ? 'Y' : 'N', USUARIO: p.perito, KILOMETROS: num(p.v.km)
  };
}

// ---------- las mismas filas, como las guarda la planilla ----------
const pctCelda = v => v === null ? null : { n: v, f: { type: 'PERCENT', pattern: '0.00%' } };
const EN_PLANILLA = { 'CUBIERTAS%_DELANTERAS': pctCelda, 'CUBIERTAS%_TRASERAS': pctCelda, FECHA: fechaCelda, 'AÑO': v => String(v ?? ''), KILOMETROS: v => String(v ?? ''), 'RECOMIENDA _TOMA': v => v === 'Y' };
const paraPlanilla = datos => Object.fromEntries(Object.entries(datos).map(([k, v]) => [k, EN_PLANILLA[k] ? EN_PLANILLA[k](v) : v]));
const alta = quien => ({ USUARIO: quien, HORA: ahora(), USUARIO_CARGA_INICIAL: quien, HORA_CARGA_INICIAL: ahora() });
// Fecha de una celda → AAAA-MM-DD (número de serie, o texto día/mes/año)
function fechaISO(v) {
  if (typeof v === 'number') return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(v || '').trim());
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : dia(String(v || ''));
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

const VENDIDO = new Set(['ENTREGADO', 'LIQUIDADO']), DIAS_RECIENTES = 30;

module.exports = function crearHistorico({ store, script, conClave, panelUrl }) {
  // Sin APP_TOKEN la página es pública: no se la deja escribir en datos reales.
  const activo = conClave && script.configurado(), hoja = planilla(script);

  const ruta = id => 'historico/' + id;
  const meta = async id => (await store.getDoc(ruta(id))) || { id };
  const guardar = m => store.setDoc(ruta(m.id), 'historico', m);
  const pedido = async id => { const p = await store.getDoc('peritajes/' + id); if (!p) throw Object.assign(new Error('Ese peritaje no existe'), { status: 404 }); return p; };

  // De a uno: dos envíos a la vez no pueden duplicar filas.
  let cola = Promise.resolve();
  const enOrden = f => { const r = cola.then(f, f); cola = r.catch(() => {}); return r; };

  // Deja en la planilla el auto y su peritaje. En m quedan las claves de las dos filas, para volver a las mismas si se repite.
  async function pasarPlanilla(p, m, auto, peritaje, listo) {
    const base = patenteBase(p.v.dominio), autos = await hoja.leer('CALCULADOR'), t = await hoja.leer('PERITAJE');
    const propia = m.clave && t.filas.find(f => f.get('ID_ARREGLOS') === m.clave);
    // Si ya lo peritaron en el AppSheet, dejarlo pendiente otra vez borraría ese resultado.
    if (!listo && propia && propia.get('ESTADO') === 'PERITADO') return false;

    const mismas = autos.filas.filter(f => patenteBase(f.get('DOMINIO')) === base);
    const deEse = d => d && mismas.findLast(f => String(f.get('DOMINIO')) === d);
    // Con reingresos hay varias filas: vale la de este peritaje; si no, la más nueva que no esté de baja.
    const vigentes = mismas.filter(f => f.get('ESTADO') !== 'BAJA').sort((x, y) => fechaISO(x.get('FECHA')).localeCompare(fechaISO(y.get('FECHA'))));
    const fila = deEse(m.dominio) || deEse(p.rosa) || vigentes.pop();
    if (fila) {
      if (!m.dominio) m.yaEstaba = fila.get('ESTADO') || 'sin estado';
      m.dominio = String(fila.get('DOMINIO'));
    } else {
      const n = mismas.length && 1 + Math.max(...mismas.map(f => Number(/\((\d+)\)\s*$/.exec(f.get('DOMINIO'))?.[1] || 0)));
      m.dominio = n ? `${base}(${n})` : base;
    }

    let per = propia || t.filas.findLast(f => f.get('DOMINIO') === m.dominio && f.get('ESTADO') === 'POR PERITAR');
    // Lo peritaron en el AppSheet mientras tanto: ese resultado queda y este va en otra fila.
    if (listo && per && per.get('ESTADO') === 'PERITADO' && m.peritada !== m.clave) { per = null; m.clave = ''; }
    m.clave = per ? String(per.get('ID_ARREGLOS')) : m.clave || crypto.randomBytes(4).toString('hex');
    if (listo) m.peritada = m.clave;
    await guardar(m);

    const quien = peritaje.USUARIO;
    if (!fila) await hoja.agregar(autos, { ...paraPlanilla(auto), ...alta(auto.USUARIO), DOMINIO: m.dominio });
    else if (fila.get('PERITAR') !== auto.PERITAR) await hoja.completar(autos, fila, { PERITAR: auto.PERITAR });
    if (!per) await hoja.agregar(t, { PRESUPUESTO_FINAL: 0, ...paraPlanilla(peritaje), ...alta(quien), ID_ARREGLOS: m.clave, DOMINIO: m.dominio });
    else if (listo) await hoja.completar(t, per, { ...paraPlanilla(peritaje), DOMINIO: m.dominio, HORA: ahora() });
    return true;
  }

  async function pasar(p, m) {
    if (!patente(p.v.dominio)) throw new Error('Falta la patente del auto');
    const listo = p.estado === 'terminado', auto = filaAuto(p, listo ? 'PERITADO' : 'POR PERITAR');
    const peritaje = { ...filaPendiente(p), ...(listo ? celdasPeritado(p) : {}) };
    if (!(await pasarPlanilla(p, m, auto, peritaje, listo))) return;
    copia = null;
    await script.avisar(panelUrl + '/api/peritaje', 'El panel', 'panel', { auto, peritaje, dominio: m.dominio, clave: m.clave, pdf: m.pdf?.url || '' });
  }

  // ---------- autos por peritar que están en el AppSheet ----------
  // Una lectura sirve para todos durante 2 minutos.
  let copia = null;
  async function leerPendientes() {
    const autos = await hoja.leer('CALCULADOR'), hoy = Date.now(), lista = [], estado = new Map();
    for (const f of autos.filas) {
      const dominio = String(f.get('DOMINIO')).trim(); if (!dominio) continue;
      estado.set(dominio, f.get('PERITAR'));
      if (f.get('PERITAR') !== 'POR PERITAR' || f.get('ESTADO') === 'BAJA') continue;
      const fecha = fechaISO(f.get('FECHA')), quien = String(f.get('RESPONSABLE')).trim() || String(f.get('USUARIO_CARGA_INICIAL')).split('@')[0];
      lista.push({
        dominio, patente: patenteBase(dominio), fecha, vendedor: quien, marca: String(f.get('MARCA')).trim(), modelo: String(f.get('VEHICULO')).trim(), anio: String(f.get('AÑO')).trim(),
        km: num(f.get('KM')) > 1 ? String(num(f.get('KM'))) : '', color: String(f.get('COLOR')).trim(), vin: String(f.get('NRO CHASIS')).trim(), cliente: String(f.get('DE QUIEN ES?')).trim(), nota: String(f.get('OBSERVACIONES')).trim(),
        // Los vendidos y los de hace más de un mes no tapan la lista: se ven aparte.
        anterior: VENDIDO.has(f.get('ESTADO_OPERACIÓN')) || !(hoy - Date.parse(fecha) <= DIAS_RECIENTES * 864e5)
      });
    }
    return { lista: lista.sort((a, b) => b.fecha.localeCompare(a.fecha)), estado };
  }
  function pendientes() {
    if (!copia || Date.now() - copia.de > 120e3) {
      const c = { de: Date.now(), datos: leerPendientes() }; copia = c;
      c.datos.catch(() => { if (copia === c) copia = null; });
    }
    return copia.datos;
  }

  // Copia de cada PDF en RESPALDO APPSHEET, con el nombre "DOMINIO - PERITAJE". El de la carpeta PERITAJES no se toca.
  // Al corregir un peritaje queda una copia de cada versión. Va aparte del envío: si falla, se reintenta sola.
  let respaldando = false;
  async function respaldar() {
    if (!activo || respaldando) return; respaldando = true;
    try {
      for (const { id } of (await store.listCol('historico')).filter(m => m.pdf?.id && m.respaldo !== m.pdf.id)) await enOrden(async () => {
        const m = await meta(id); if (!m.pdf?.id || m.respaldo === m.pdf.id) return;
        const p = await store.getDoc('peritajes/' + id), dominio = m.dominio || patente(p?.v?.dominio); if (!dominio) return;
        await script.pedir('informe', { tipo: 'peritaje', nombre: dominio + ' - PERITAJE', clave: 'peritaje/' + m.pdf.id, copiaDe: m.pdf.id });
        m.respaldo = m.pdf.id; await guardar(m);
      });
    } catch (e) { console.error('[respaldo]', e.message); } finally { respaldando = false; }
  }
  if (activo) { setTimeout(respaldar, 60e3).unref(); setInterval(respaldar, 10 * 60e3).unref(); }

  return {
    respaldar,
    estado: () => ({ historico: activo, drive: activo }),
    lista: () => store.listCol('historico'),
    // { lista, peritados: los que se dejaron acá y ya se peritaron en el AppSheet }
    async pendientes() {
      if (!activo) return { lista: [], peritados: [] };
      const { lista, estado } = await pendientes();
      return { lista, peritados: (await store.listCol('historico')).filter(m => m.fila === 'pendiente' && estado.get(m.dominio) === 'PERITADO').map(m => m.id) };
    },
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
        m.pdf = { id: j.id, url: j.url, de: p.actualizado }; m.errorPdf = ''; setTimeout(respaldar, 2000).unref();
      } catch (e) { console.error('[drive]', id, e.message); m.errorPdf = e.message.slice(0, 200); }
      await guardar(m); return m;
    })
  };
};
