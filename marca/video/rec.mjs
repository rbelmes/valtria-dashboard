import { chromium } from 'playwright';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args:['--no-sandbox'] });
const p = await b.newPage({ viewport:{width:960,height:540} }); await p.goto('file:///tmp/vid/anim.html');
const N=192; for (let i=0;i<N;i++){ await p.evaluate(t=>draw(t), i*8/N); await p.locator('#c').screenshot({ path:`/tmp/vid/frames/f${String(i).padStart(3,'0')}.png` }); }
await b.close();
