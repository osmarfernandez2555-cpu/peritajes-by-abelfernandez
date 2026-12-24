/**
 * Guarda los PDF de peritajes en la carpeta PERITAJES (dentro de TUTU 2025).
 *
 * Instalación, con la cuenta dueña de la carpeta:
 *  1. script.google.com → Proyecto nuevo → pegar este archivo.
 *  2. Configuración del proyecto → Propiedades de la secuencia de comandos:
 *       SECRETO = una clave larga inventada
 *       CARPETA = el id de la carpeta PERITAJES (lo que sigue a /folders/ en su dirección)
 *  3. Implementar → Nueva implementación → Aplicación web.
 *       Ejecutar como: yo. Quién tiene acceso: cualquier persona.
 *  4. En Railway: DRIVE_URL = la dirección que termina en /exec
 *                 DRIVE_SECRET = el mismo SECRETO
 */
function doPost(e) {
  var responder = function (o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); };
  try {
    var props = PropertiesService.getScriptProperties();
    var secreto = props.getProperty('SECRETO');
    var b = JSON.parse(e.postData.contents);
    if (!secreto || b.secret !== secreto) return responder({ ok: false, error: 'Clave incorrecta' });
    var carpeta = DriveApp.getFolderById(props.getProperty('CARPETA'));
    var archivo = carpeta.createFile(Utilities.newBlob(Utilities.base64Decode(b.dataB64), 'application/pdf', b.filename));
    if (b.reemplaza) quitarAnterior(carpeta, b.reemplaza);
    return responder({ ok: true, id: archivo.getId(), url: 'https://drive.google.com/file/d/' + archivo.getId() + '/view' });
  } catch (err) {
    return responder({ ok: false, error: String(err && err.message || err) });
  }
}

// Al corregir un peritaje, la versión anterior va a la papelera. Solo si está en esta carpeta.
function quitarAnterior(carpeta, id) {
  try {
    var viejo = DriveApp.getFileById(id), padres = viejo.getParents();
    while (padres.hasNext()) if (padres.next().getId() === carpeta.getId()) { viejo.setTrashed(true); return; }
  } catch (err) { /* ya no existe: no hay nada para quitar */ }
}
