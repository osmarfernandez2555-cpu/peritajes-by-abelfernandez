# Peritajes by Abel Fernández

App de peritajes de Tutu Automotores: fotos guiadas con detección de daños por IA, descripción del auto por voz, hallazgos con costo, checklist, oferta de toma conectada al [cotizador](https://calculador-de-toma-production.up.railway.app/) e informe descargable.

## Instalarla en el celular

- **iPhone:** abrí el link de Railway en **Safari** → botón Compartir (cuadrado con flecha) → **Agregar a inicio** → Agregar. Queda el ícono de Tutu y abre a pantalla completa.
- **Android:** abrí el link en **Chrome** → menú ⋮ → **Instalar app** (o "Agregar a la pantalla principal").

## Cómo está armada

- `app.html`: la app tal cual corre en claude.ai. Después de cambiarla, correr `python3 build.py` para generar `public/index.html`.
- `public/index.html`: la app con lo necesario para instalarla en iPhone y Android (generado por `build.py`).
- `public/manifest.webmanifest`, `public/sw.js` y los íconos: app instalable.
- `public/claude-shim.js`: fuera de claude.ai conecta la app con este servidor (base de datos, fotos, IA, dictado y descargas).
- `historico.js`: qué se lee y se escribe en la planilla del AppSheet, en el panel de TUTU y en Drive. `script-google.js`: la conexión con el script de Google.
- `server.js`: guarda peritajes y fotos en PostgreSQL y llama a la IA (Gemini, o Claude si no hay clave de Gemini).

## Deploy en Railway

1. Railway → **New Project → Deploy from GitHub repo** → elegí `peritajes-by-abelfernandez`.
2. En el mismo proyecto: **+ New → Database → PostgreSQL**.
3. En el servicio de la app → **Variables** → agregá:
   - `DATABASE_URL`: tocá "Add Reference" y elegí la de Postgres (`${{Postgres.DATABASE_URL}}`).
   - `GEMINI_API_KEY`: tu clave de Google AI Studio (aistudio.google.com → Get API key).
   - `APP_TOKEN`: una clave para que solo entren los de Tutu (opcional, recomendado).
   - `GEMINI_MODEL` (opcional): por defecto `gemini-3.5-flash`; si tu clave no lo tiene, usa solo `gemini-flash-latest`.
   - `COTIZADOR_TOKEN`: solo si el cotizador tiene `APP_TOKEN`; poné la misma clave.
   - `COTIZADOR_URL` (opcional): por defecto `https://calculador-de-toma-production.up.railway.app`.
   - Alternativa: sin `GEMINI_API_KEY`, usa `ANTHROPIC_API_KEY` (Claude, modelo `ANTHROPIC_MODEL`).
4. **Settings → Networking → Generate Domain** y abrí el link.
5. Con `APP_TOKEN` puesto, cada persona entra con el mail y la clave de los accesos de TUTU (`usuarios.js`; del otro lado, `entrar.js` en tutu-appshet). La sesión queda en el equipo y cada peritaje guarda quién lo cargó y quién lo cambió. La clave ya no sirve para entrar (decisión de Adrián, 28/12/2026), pero tiene que seguir puesta: sin ella la página queda abierta. Para volver a aceptarla, `SOLO_MAIL=0`.

Sin `DATABASE_URL` guarda en archivos dentro de `data/`: en Railway se borran en cada deploy, salvo que montes un Volume en `/app/data`.

## Carga del vendedor, histórico y Drive

El vendedor entra con **Soy vendedor** y deja el auto **Por peritar**. El perito lo abre, toca **Empezar peritaje** y, al marcarlo terminado, se envía solo a lo que esté conectado. Sin esta conexión la app funciona igual, pero no escribe afuera:

- `APP_TOKEN`: sin clave, la página es pública y no se la deja escribir.
- `SCRIPT_GOOGLE_URL`: la dirección `/exec` del script de Google "TUTU - Apps", compartido con Cierre de ventas. Con la cuenta que lo publicó, lee y completa la planilla del AppSheet TUTU - APP y guarda los PDF en la carpeta PERITAJES.
- `PANEL_URL`: el panel de TUTU; ya apunta al publicado.

Ninguna de las dos lleva claves: el panel y el script vienen a buscar cada pedido a `/api/script/<código>`, que sirve una sola vez.

Cada auto y cada peritaje va primero a la planilla (acción `planilla` del script) y después al panel, con las mismas claves: DOMINIO e ID_ARREGLOS. Así la copia automática de la planilla al panel no los duplica. Qué hace en los dos:

- Auto nuevo: agrega una fila en CALCULADOR (PENDIENTE, POR PERITAR) y una en PERITAJE (POR PERITAR).
- Auto que ya estaba: de CALCULADOR cambia solo PERITAR.
- Patentes repetidas: usa la fila más nueva que no esté de baja; si todas son de baja, agrega el reingreso como `PATENTE(1)`.
- Terminado: completa esa misma fila de PERITAJE con textos, montos y total. El link al PDF va solo al panel, que lo muestra como botón: la planilla no tiene esa columna.
- Si alguien lo peritó en el AppSheet mientras tanto, ese resultado no se pisa.
- Motor, tren inferior, eléctrico, escáner y "otro" van a mecánica; neumáticos a cubiertas; el resto a estética. "Reventa" cuenta como toma recomendada y el dictamen queda en OBSERVACIONES.
- Los trabajos del paso 5 (parabrisas, service, cubiertas, pulido, correa, ITV y duplicado de llave) van con sí o no y su total, cada uno en su columna del ERP y sin sumar en mecánica ni estética. En la planilla, los que no tienen columna quedan escritos en OBSERVACIONES. DUPLICADO_LLAVE = NO quiere decir que hay que hacerlo.
- Borrar un peritaje en la app no borra nada de la planilla, del panel ni de Drive.

Los autos que se cargan en el AppSheet como POR PERITAR (`/api/pendientes`) le aparecen solos al perito. Los vendidos y los de hace más de 30 días quedan detrás de "Ver anteriores". `/api/salud` dice, sin clave ni datos, si la planilla responde.

## Chat

El botón **Chat** aparece si la IA está conectada. Los controles y el guardado son los mismos de los formularios.

- Fuera de un peritaje: deja un auto por peritar, corrige uno pendiente, lo abre o contesta qué autos vienen. No guarda nada sin tocar el botón. A la IA le llega la lista de autos sin terminar (patente, auto, día y vendedor), sin datos de clientes.
- Los autos que se cargaron en el AppSheet los encuentra y los abre, pero no los corrige: eso se hace en el AppSheet.
- Dentro de un peritaje: carga fallas, checklist, datos del auto, conclusión y dictamen en el momento, y se puede **Deshacer**. Terminar el peritaje sigue siendo un botón.

## Errores comunes

- **"Modo local" arriba a la derecha:** el servidor no responde o la clave está mal. Revisá Railway → Deployments → View logs.
- **"Falta GEMINI_API_KEY en Railway":** cargá la variable y esperá el redeploy.
- **"La GEMINI_API_KEY no es válida":** copiala de nuevo desde AI Studio, sin espacios.
- **"Se llegó al límite de Gemini":** la clave gratuita tiene un tope por minuto y por día. Esperá o activá la facturación en AI Studio.
- **"Clave inválida":** la clave que pusiste no coincide con `APP_TOKEN`. Borrá los datos del sitio en el navegador para que la vuelva a pedir.
- **"No se pudo preparar la base"** en los logs: `DATABASE_URL` mal referenciada.
- **El micrófono no aparece:** el dictado anda en Chrome (compu o Android). En iPhone usá el micrófono del teclado.
- **La IA tarda o falla con muchas fotos:** analizá de a una con el botón ✦ de cada foto.

## Precio InfoAuto automático

En el paso **Toma**, la app busca sola el precio en el cotizador con la marca, el modelo, la versión y el año del paso **Auto**. Si la versión nunca se consultó en Nexo, pide confirmación antes de gastar 1 consulta. Si eligió otra versión, debajo aparecen las alternativas para cambiarla.

- **"El cotizador pide clave":** cargá `COTIZADOR_TOKEN` con el `APP_TOKEN` del cotizador.
- **"No encontré ese auto en InfoAuto":** escribí el modelo y la versión como en InfoAuto (ej.: modelo `208`, versión `Allure 1.6`).

## API

Con `APP_TOKEN`, mandarlo en el header `x-api-key`.

- `GET /api/estado`
- `GET /api/col/peritajes`: todos los peritajes.
- `GET|PUT|DELETE /api/doc/peritajes/:id`
- `POST /api/fotos` (cuerpo: la imagen) → `{ id }`, se ve en `/_blob/:id`
- `POST /api/cotizar` `{ marca, modelo, version, anio, km }` o `{ codia, anio, km, gastarConsulta }`: precio InfoAuto vía el cotizador
- `POST /api/ia` `{ prompt, images: [{ mime, b64 }], json }` → `{ text }`
