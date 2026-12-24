// Pasa los peritajes al panel de TUTU (tablas CALCULADOR y PERITAJE) y los PDF a Drive.
// Apagado sin APP_TOKEN. Drive también necesita SCRIPT_GOOGLE_URL (el script de Google "TUTU - Apps").
// La planilla del AppSheet TUTU - APP no se toca. El panel busca el auto y completa la fila: ver peritajes.js en su código.
const num = v => { const s = String(v ?? '').replace(/[^\d]/g, ''); return s ? Number(s) : null; };
const mayus = v => String(v ?? '').trim().toUpperCase();
const patente = v => mayus(v).replace(/[^A-Z0-9]/g, '');
const dia = iso => /^\d{4}-\d{2}-\d{2}/.test(iso || '') ? iso.slice(0, 10) : '';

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
    ESTADO: 'PENDIENTE', PERITAR: peritar, FECHA_PERITAJE: dia(p.cita || p.fecha), 'MONEDA OPERACION': 'ARS', 'NRO CHASIS': mayus(p.v.vin), PROPIETARIO: 'EXTERNO',
    USUARIO: quien, USUARIO_CARGA_INICIAL: quien
  };
}
function filaPendiente(p) {
  return { FECHA: dia(p.cita || p.fecha), VEHICULO: autoTexto(p), ESTADO: 'POR PERITAR', USUARIO: p.vendedor || p.perito, KILOMETROS: num(p.v.km) };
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
    'RECOMIENDA _TOMA': p.veredicto !== 'no' ? 'Y' : 'N', USUARIO: p.perito, KILOMETROS: num(p.v.km)
  };
}

module.exports = function crearHistorico({ store, script, conClave, panelUrl }) {
  // Sin APP_TOKEN la página es pública: no se la deja escribir en datos reales.
  const drive = conClave && script.configurado();

  const ruta = id => 'historico/' + id;
  const meta = async id => (await store.getDoc(ruta(id))) || { id };
  const guardar = m => store.setDoc(ruta(m.id), 'historico', m);
  const pedido = async id => { const p = await store.getDoc('peritajes/' + id); if (!p) throw Object.assign(new Error('Ese peritaje no existe'), { status: 404 }); return p; };

  // De a uno: dos envíos a la vez no pueden duplicar filas.
  let cola = Promise.resolve();
  const enOrden = f => { const r = cola.then(f, f); cola = r.catch(() => {}); return r; };

  async function pasar(p, m) {
    if (!patente(p.v.dominio)) throw new Error('Falta la patente del auto');
    const listo = p.estado === 'terminado';
    const r = await script.avisar(panelUrl + '/api/peritaje', 'El panel', 'panel', {
      auto: filaAuto(p, listo ? 'PERITADO' : 'POR PERITAR'),
      peritaje: { ...filaPendiente(p), ...(listo ? celdasPeritado(p) : {}) }, clave: m.clave || '', pdf: m.pdf?.url || ''
    });
    m.clave = r.clave;
  }

  return {
    estado: () => ({ historico: conClave, drive }),
    lista: () => store.listCol('historico'),
    // Se puede repetir: completa la misma fila, no crea otra.
    enviar: id => enOrden(async () => {
      const p = await pedido(id), m = await meta(id);
      if (!conClave || !['pendiente', 'terminado'].includes(p.estado)) return m;
      try { await pasar(p, m); Object.assign(m, { fila: p.estado, enviado: p.actualizado, error: '' }); }
      catch (e) { console.error('[historico]', id, e.message); m.error = e.message.slice(0, 200); }
      await guardar(m); return m;
    }),
    subirPdf: (id, buf) => enOrden(async () => {
      if (!drive) throw Object.assign(new Error('Falta configurar el Drive'), { status: 503 });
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
