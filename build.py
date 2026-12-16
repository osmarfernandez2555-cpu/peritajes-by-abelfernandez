# Arma public/index.html a partir de la app de claude.ai (app.html) sumando lo que necesita fuera de claude.ai:
# el puente claude-shim.js y las etiquetas para instalarla en iPhone y Android.
import pathlib
src = pathlib.Path('app.html').read_text(encoding='utf-8')
head = '''<script src="claude-shim.js"></script>
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="icon" type="image/png" href="/icon-192.png">
<meta name="theme-color" content="#0F1B2A">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Peritajes">
'''
a = '<link rel="preconnect" href="https://fonts.googleapis.com">'
assert a in src
out = src.replace(a, head + a, 1).replace('<meta name="viewport" content="width=device-width,initial-scale=1">', '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">', 1)
out = (out.replace('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js', '/vendor/html2canvas.min.js')
         .replace('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', '/vendor/jspdf.umd.min.js'))  # PDF servido desde Railway
pathlib.Path('public/index.html').write_text(out, encoding='utf-8')
print('public/index.html listo')
