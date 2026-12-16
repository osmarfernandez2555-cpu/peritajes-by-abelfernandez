# Peritajes by Abel Fernández

App de peritajes de Tutu Automotores: fotos guiadas con detección de daños por IA, descripción del auto por voz, hallazgos con costo, checklist, oferta de toma conectada al [cotizador](https://calculador-de-toma-production.up.railway.app/) e informe descargable.

## Cómo está armada

- `public/index.html`: la app (la misma que corre en claude.ai).
- `public/claude-shim.js`: fuera de claude.ai conecta la app con este servidor (base de datos, fotos, IA, dictado y descargas).
- `server.js`: guarda peritajes y fotos en PostgreSQL y llama a la IA (Gemini, o Claude si no hay clave de Gemini).

## Deploy en Railway

1. Railway → **New Project → Deploy from GitHub repo** → elegí `peritajes-by-abelfernandez`.
2. En el mismo proyecto: **+ New → Database → PostgreSQL**.
3. En el servicio de la app → **Variables** → agregá:
   - `DATABASE_URL`: tocá "Add Reference" y elegí la de Postgres (`${{Postgres.DATABASE_URL}}`).
   - `GEMINI_API_KEY`: tu clave de Google AI Studio (aistudio.google.com → Get API key).
   - `APP_TOKEN`: una clave para que solo entren los de Tutu (opcional, recomendado).
   - `GEMINI_MODEL` (opcional): por defecto `gemini-3.5-flash`; si tu clave no lo tiene, usa solo `gemini-flash-latest`.
   - Alternativa: sin `GEMINI_API_KEY`, usa `ANTHROPIC_API_KEY` (Claude, modelo `ANTHROPIC_MODEL`).
4. **Settings → Networking → Generate Domain** y abrí el link.
5. Si pusiste `APP_TOKEN`, la página la pide una vez por equipo.

Sin `DATABASE_URL` guarda en archivos dentro de `data/`: en Railway se borran en cada deploy, salvo que montes un Volume en `/app/data`.

## Errores comunes

- **"Modo local" arriba a la derecha:** el servidor no responde o la clave está mal. Revisá Railway → Deployments → View logs.
- **"Falta GEMINI_API_KEY en Railway":** cargá la variable y esperá el redeploy.
- **"La GEMINI_API_KEY no es válida":** copiala de nuevo desde AI Studio, sin espacios.
- **"Se llegó al límite de Gemini":** la clave gratuita tiene un tope por minuto y por día. Esperá o activá la facturación en AI Studio.
- **"Clave inválida":** la clave que pusiste no coincide con `APP_TOKEN`. Borrá los datos del sitio en el navegador para que la vuelva a pedir.
- **"No se pudo preparar la base"** en los logs: `DATABASE_URL` mal referenciada.
- **El micrófono no aparece:** el dictado anda en Chrome (compu o Android). En iPhone usá el micrófono del teclado.
- **La IA tarda o falla con muchas fotos:** analizá de a una con el botón ✦ de cada foto.

## API

Con `APP_TOKEN`, mandarlo en el header `x-api-key`.

- `GET /api/estado`
- `GET /api/col/peritajes`: todos los peritajes.
- `GET|PUT|DELETE /api/doc/peritajes/:id`
- `POST /api/fotos` (cuerpo: la imagen) → `{ id }`, se ve en `/_blob/:id`
- `POST /api/ia` `{ prompt, images: [{ mime, b64 }], json }` → `{ text }`
