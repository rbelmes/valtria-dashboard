// Graba los cuadros de la portada: node rec.mjs  (requiere Playwright + Chrome). Luego ffmpeg (ver CLAUDE.md).
import { chromium } from 'playwright';
const FPS = 30, T = 8, N = FPS * T, dir = process.argv[2] || '/tmp/vid';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args:['--no-sandbox'] });
const p = await b.newPage({ viewport:{ width:1920, height:1080 } }); await p.goto('file://' + dir + '/anim.html');
for (let i = 0; i < N; i++) { await p.evaluate(t => draw(t), i * T / N); await p.locator('#c').screenshot({ path: `${dir}/frames/f${String(i).padStart(3,'0')}.png` }); }
await b.close();
