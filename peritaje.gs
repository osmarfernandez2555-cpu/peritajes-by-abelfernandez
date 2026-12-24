/**
 * Parte de peritajes del script de Google compartido: guarda el PDF en la carpeta PERITAJES (TUTU 2025).
 * La llama doPost (principal.gs) con accion "peritaje", después de validar el token.
 *   datos: { filename, dataB64, reemplaza }  →  { ok, id, url } o { ok: false, error }
 */
var CARPETA_PERITAJES = '1OyFASOkqZow-KveSx5y-uk4LpoJB4ZLU';

function peritaje_(datos) {
  try {
    var bytes = Utilities.base64Decode(String(datos.dataB64 || ''));
    if (Utilities.newBlob(bytes.slice(0, 5)).getDataAsString() !== '%PDF-') return { ok: false, error: 'El archivo no es un PDF' };
    var nombre = String(datos.filename || '').trim();
    if (!/\.pdf$/i.test(nombre)) return { ok: false, error: 'Falta el nombre del PDF' };
    var carpeta = DriveApp.getFolderById(CARPETA_PERITAJES);
    var archivo = carpeta.createFile(Utilities.newBlob(bytes, 'application/pdf', nombre));
    if (datos.reemplaza) quitarPeritajeAnterior_(carpeta, String(datos.reemplaza));
    return { ok: true, id: archivo.getId(), url: 'https://drive.google.com/file/d/' + archivo.getId() + '/view' };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

// Al corregir un peritaje, la versión anterior va a la papelera. Solo si está en esta carpeta.
function quitarPeritajeAnterior_(carpeta, id) {
  try {
    var viejo = DriveApp.getFileById(id), padres = viejo.getParents();
    while (padres.hasNext()) if (padres.next().getId() === carpeta.getId()) { viejo.setTrashed(true); return; }
  } catch (err) { /* ya no existe: no hay nada para quitar */ }
}
