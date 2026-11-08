// Arma una versión de un solo archivo (CSS y JS en línea) para publicarla como página.
// Uso: node scripts/build-single.js salida.html [historial.json]
// Si se pasa un historial (estado exportado), la página arranca con esos datos la primera vez.
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const out = process.argv[2] || path.join(dir, 'dist', 'compras-super.html');
const seedFile = process.argv[3];
const seedScript = seedFile
  ? `<script>window.COMPRAS_SEED = ${fs.readFileSync(seedFile, 'utf8').replace(/</g, '\\u003c')};</script>\n`
  : '';

let html = read('index.html');
const body = html.match(/<body>([\s\S]*)<\/body>/)[1]
  // Dentro del visor de páginas las descargas no están permitidas: queda "Copiar respaldo".
  .replace(/\s*<button id="btnExport"[^>]*>[^<]*<\/button>/, '')
  .replace(/<script src="engine.js"><\/script>/, () => `${seedScript}<script>\n${read('engine.js')}\n</script>`)
  .replace(/<script src="app.js"><\/script>/, () => `<script>\n${read('app.js')}\n</script>`);
const page = `<title>Compras Super</title>
<meta name="claude:viewport-fit-sides" content="cover">
<meta name="theme-color" content="#1f7a4d">
<style>
${read('styles.css')}
</style>
${body.trim()}
`;
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, page);
console.log('OK', out, (page.length / 1024).toFixed(1) + ' KB');
