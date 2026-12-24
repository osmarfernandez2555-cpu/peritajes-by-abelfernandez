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
- `historico.js`: envío a la planilla del AppSheet y a Drive. `peritaje.gs`: la parte de peritajes del script de Google que recibe los PDF.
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
5. Si pusiste `APP_TOKEN`, la página la pide una vez por equipo.

Sin `DATABASE_URL` guarda en archivos dentro de `data/`: en Railway se borran en cada deploy, salvo que montes un Volume en `/app/data`.

## Carga del vendedor, histórico y Drive

El vendedor entra con **Soy vendedor** y deja el auto **Por peritar**. El perito lo abre, toca **Empezar peritaje** y, al marcarlo terminado, se envía solo a lo que esté conectado. Sin estas variables la app funciona igual, pero no escribe afuera:

- **Histórico** (planilla PERITAJE del AppSheet TUTU - APP): `GOOGLE_SERVICE_ACCOUNT` (el JSON completo de la cuenta de servicio) y `PERITAJES_SHEET_ID`. La planilla tiene que estar compartida como **Editor** con el mail de esa cuenta.
- **PDF en la carpeta PERITAJES**: `DRIVE_URL`, la dirección `/exec` del script de Google compartido con Cierre de ventas. Usa la misma `GOOGLE_SERVICE_ACCOUNT` para identificarse: no hay otra clave.
- Las dos exigen `APP_TOKEN`: sin clave, la página es pública y no se la deja escribir.

Qué hace en la planilla:

- Auto nuevo: agrega una fila en CALCULADOR (PENDIENTE, POR PERITAR) y una en PERITAJE (POR PERITAR).
- Auto que ya estaba: de CALCULADOR cambia solo la celda PERITAR.
- Terminado: completa esa misma fila de PERITAJE con textos, montos y total. Motor, tren inferior, eléctrico, escáner y "otro" van a mecánica; neumáticos a cubiertas; el resto a estética. "Reventa" cuenta como toma recomendada y el dictamen queda en OBSERVACIONES.
- Si PERITAJE tiene una columna llamada `PDF`, ahí guarda el link. En el AppSheet, esa columna de tipo Url es la que se muestra como botón **Ver**.
- Borrar un peritaje en la app no borra nada de la planilla ni de Drive.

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
