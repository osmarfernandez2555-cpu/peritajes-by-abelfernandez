/* Conexión con el script de Google "TUTU - Apps" (script-google/): guarda los PDF en Drive con la cuenta que lo publicó.
   No usa claves: el pedido queda guardado acá con un código al azar y el script viene a buscarlo a la dirección fija de esta app.
   Si a la dirección del script le escribe otro, no hay ningún pedido esperando y no hace nada. */
const crypto = require('crypto');
const URL_SCRIPT = (process.env.SCRIPT_GOOGLE_URL || '').trim();
const APP = 'peritajes';
const pendientes = new Map();

async function pedir(accion, datos = {}) {
  if (!URL_SCRIPT) throw new Error('Falta conectar el script de Google (SCRIPT_GOOGLE_URL en Railway)');
  return avisar(URL_SCRIPT, 'El script de Google', accion, datos);
}
/* Deja el pedido guardado y le pasa a la otra app solo el código para que venga a buscarlo */
async function avisar(url, quien, accion, datos) {
  const id = crypto.randomBytes(32).toString('hex');
  pendientes.set(id, { accion, ...datos });
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ app: APP, id }), signal: AbortSignal.timeout(90000) });
    const j = await r.json().catch(() => null);
    if (!j || !j.ok) throw new Error(quien + ' respondió: ' + ((j && j.error) || r.status));
    return j;
  } finally { pendientes.delete(id); }
}
/* GET /api/script/:id — sin PIN: el código al azar sirve una sola vez */
function entregar(req, res) {
  const p = pendientes.get(req.params.id); pendientes.delete(req.params.id);
  res.set('cache-control', 'no-store');
  if (!p) return res.status(404).json({ error: 'No hay ningún pedido con ese código' });
  res.json(p);
}
module.exports = { pedir, avisar, entregar, configurado: () => !!URL_SCRIPT };
