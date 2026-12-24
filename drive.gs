/**
 * Guarda los PDF de peritajes en la carpeta PERITAJES (dentro de TUTU 2025).
 *
 * Instalación, con la cuenta dueña de la carpeta:
 *  1. script.google.com/create → borrar lo que aparece, pegar este archivo entero y guardar.
 *  2. Elegir la función "preparar", tocar Ejecutar y aceptar los permisos.
 *     Abajo, en el registro, aparece la clave (DRIVE_SECRET). No compartirla por chat ni por mail.
 *  3. Implementar → Nueva implementación → Aplicación web.
 *     Ejecutar como: yo. Quién tiene acceso: cualquier persona. Sin la clave, el script no hace nada.
 *  4. En Railway, servicio de peritajes: DRIVE_URL = la dirección que termina en /exec
 *                                        DRIVE_SECRET = la clave del paso 2
 */
var CARPETA = '1OyFASOkqZow-KveSx5y-uk4LpoJB4ZLU';

function preparar() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SECRETO')) props.setProperty('SECRETO', Utilities.getUuid() + Utilities.getUuid());
  Logger.log('Carpeta: ' + DriveApp.getFolderById(CARPETA).getName());
  Logger.log('DRIVE_SECRET: ' + props.getProperty('SECRETO'));
}

function doPost(e) {
  var responder = function (o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); };
  try {
    var secreto = PropertiesService.getScriptProperties().getProperty('SECRETO');
    var b = JSON.parse(e.postData.contents);
    if (!secreto || b.secret !== secreto) return responder({ ok: false, error: 'Clave incorrecta' });
    var carpeta = DriveApp.getFolderById(CARPETA);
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
