#!/usr/bin/env node
/**
 * Valtria Capital — Arma la demo estática en docs/ (la que publica GitHub Pages) a partir de apps-script/.
 *   docs/index.html  = apps-script/Index.html + 3 scripts inyectados en <head>
 *   docs/datos.js    = datos ficticios (datos/demo-datos.json)
 *   docs/gas-shim.js = simulador de Apps Script + Mock
 *   docs/backend.js  = los 4 archivos .gs concatenados, SIN cambios
 * Uso: node tools/build-demo.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const leer = p => readFileSync(join(raiz, p), 'utf8');
const docs = join(raiz, 'docs');
mkdirSync(docs, { recursive: true });

const GS = ['Code.gs', 'Vistas.gs', 'Rapido.gs', 'Calidad.gs'];
const backend = GS.map(f => '/* ===== apps-script/' + f + ' ===== */\n' + leer('apps-script/' + f)).join('\n\n');
writeFileSync(join(docs, 'backend.js'), '/* Generado por tools/build-demo.mjs: no editar. */\n' + backend + '\n');
writeFileSync(join(docs, 'gas-shim.js'), leer('tools/gas-shim.js'));
writeFileSync(join(docs, 'datos.js'), '/* Datos 100 % ficticios. Generado por tools/build-demo.mjs. */\nwindow.DATOS=' + leer('datos/demo-datos.json').trim() + ';\n');

const ECHARTS = '<script src="https://cdn.jsdelivr.net/npm/echarts@5.5.0/dist/echarts.min.js"></script>';
let html = leer('apps-script/Index.html');
if (html.indexOf(ECHARTS) < 0) throw new Error('No encuentro la etiqueta de ECharts en Index.html');
html = html.replace(ECHARTS, ECHARTS + '\n<!-- Demo estática: datos ficticios + backend .gs ejecutado en el navegador -->\n' +
  '<script src="datos.js"></script>\n<script src="gas-shim.js"></script>\n<script src="backend.js"></script>');
html = html.replace('<title>Valtria Capital — Reporte gerencial</title>', '<title>Valtria Capital — Reporte gerencial (demo)</title>');
// Video de portada: en la demo se sirve desde la misma carpeta (docs/media); en Apps Script, desde la URL de Pages
const PAGES = 'https://rbelmes.github.io/valtria-dashboard/media/';
if (html.indexOf(PAGES) < 0) throw new Error('No encuentro la URL del video en Index.html');
html = html.split(PAGES).join('media/');
mkdirSync(join(docs, 'media'), { recursive: true });
['portada-1080.mp4', 'portada-720.mp4'].forEach(f => copyFileSync(join(raiz, 'marca/video', f), join(docs, 'media', f)));
writeFileSync(join(docs, 'index.html'), html);
writeFileSync(join(docs, '.nojekyll'), '');
console.log('docs/ listo: index.html, datos.js, gas-shim.js, backend.js, media/');
