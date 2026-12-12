import { Device, sleep, log } from './rig.mjs';
const dev = new Device('6a61c968');
const row = (xml) => { const i = xml.indexOf('resource-id="strand-'); return i < 0 ? 'no rows' : [...xml.slice(i, i + 3000).matchAll(/text="([^"]*)"/g)].map(m => m[1]).filter(Boolean).slice(0, 5).join(' | '); };
dev.open('chat://strands'); await sleep(8000); log(`list: ${row(dev.ui())}`);
const id = (dev.ui().match(/resource-id="strand-([0-9a-f-]{36})"/) ?? [])[1];
dev.open(`chat://strand/${id}`);
const t = Date.now(); await dev.waitFor((x) => x.includes('unread-2'), 60000, 1000); log(`chat shows unread-2 after ${Date.now() - t} ms`);
await sleep(3000);
dev.open('chat://strands');
for (let i = 0; i < 12; i++) { await sleep(5000); log(`list +${(i + 1) * 5}s: ${row(dev.ui())}`); }
