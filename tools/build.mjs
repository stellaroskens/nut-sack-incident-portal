// Builds the hunt from private/content.mjs.
//   docs/index.html          the published hunt: every page is encrypted, no answers inside
//   private/preview.html     the host's preview: same pages, plus answers and a jump bar
//   private/cards.html       printable QR notes and the answer sheet
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { webcrypto as wc, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import QR from 'qrcode';

const root = new URL('..', import.meta.url), at = p => fileURLToPath(new URL(p, root));
const read = p => readFileSync(at(p), 'utf8');
const ITER = 150000;
const b64 = b => Buffer.from(b).toString('base64');
const norm = s => String(s).normalize('NFKD').toUpperCase().replace(/[^A-Z0-9]/g, '');
const seal = async (key, obj) => {
  const iv = randomBytes(12);
  return { iv: b64(iv), ct: b64(await wc.subtle.encrypt({ name: 'AES-GCM', iv }, key, Buffer.from(JSON.stringify(obj)))) };
};
async function lock(passes, near, content) {
  const salt = randomBytes(16), raw = randomBytes(32), doors = [];
  const door = async (pass, obj) => {
    const base = await wc.subtle.importKey('raw', Buffer.from(pass), 'PBKDF2', false, ['deriveKey']);
    const key = await wc.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    doors.push(await seal(key, obj));
  };
  for (const p of new Set(passes)) await door(p, { k: b64(raw) });
  for (const [p, msg] of Object.entries(near || {})) await door(norm(p), { near: msg });
  doors.sort(() => Math.random() - .5);
  return { salt: b64(salt), doors, box: await seal(await wc.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']), content) };
}

// Codes and QR secrets are made once and then kept, so printed notes survive a rebuild.
const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const word = n => Array.from(randomBytes(n), b => abc[b % abc.length]).join('');
const secretsFile = at('private/secrets.json');
if (!existsSync(secretsFile)) {
  const s = { qr: {}, release: word(4) + '-' + word(4) };
  for (let n = 1; n <= 11; n++) s.qr[n] = word(5) + '-' + word(5);
  writeFileSync(secretsFile, JSON.stringify(s, null, 2));
}
const X = JSON.parse(readFileSync(secretsFile, 'utf8'));
const { default: make } = await import(new URL('private/content.mjs', root));

async function bundle(preview) {
  const missing = [];
  const need = (n, what) => { missing.push({ n, what }); return preview ? `<div class="need"><b>Still needed:</b> ${what}</div>` : ''; };
  const C = make({ need, preview });
  const out = { iter: ITER, lockHours: C.lockHours, welcome: C.welcome, stages: {} };
  const answers = {};
  for (const st of C.stages) {
    const n = st.n;
    const open = preview || !missing.some(m => m.n === n);
    answers[n] = st.parts.map(p => p.answers[0]);
    if (!open) continue;
    let inner = { reward: st.reward };
    for (const p of [...st.parts].reverse()) {
      const { answers: a, near, ...show } = p;
      inner = { part: { ...show, lock: await lock(a.map(norm), near, inner) } };
    }
    out.stages[n] = await lock([n === 1 ? 'START' : norm(X.qr[n])], null, { html: st.html, solo: st.solo, ...inner });
  }
  if (preview || !missing.some(m => m.n === 12)) out.final = await lock([C.stages.map(s => s.reward.piece).join('')], null, C.final);
  out.release = await lock([norm(X.release)], null, { ok: 1 });
  const font = (pkg, fam, w, st = 'normal') => `@font-face{font-family:"${fam}";font-weight:${w};font-style:${st};font-display:swap;src:url(data:font/woff2;base64,${b64(readFileSync(at(`node_modules/@fontsource/${pkg}/files/${pkg}-latin-${w}-${st}.woff2`)))})}`;
  const fonts = [['libre-franklin', 'Libre Franklin', 400], ['libre-franklin', 'Libre Franklin', 600], ['libre-franklin', 'Libre Franklin', 700], ['libre-baskerville', 'Libre Baskerville', 400], ['libre-baskerville', 'Libre Baskerville', 400, 'italic'], ['barlow-condensed', 'Barlow Condensed', 600], ['courier-prime', 'Courier Prime', 400]].map(a => font(...a)).join('\n');
  const js = o => JSON.stringify(o).replace(/</g, '\\u003c');
  const put = { '/*FONTS*/': fonts, '/*STYLE*/': read('src/style.css'), '/*APP*/': read('src/app.js'), '/*DATA*/null': js(out), '/*PREVIEW*/null': preview ? js({ answers, qr: X.qr }) : 'null' };
  let html = read('src/index.html');
  for (const [k, v] of Object.entries(put)) html = html.replace(k, () => v);
  if (preview) html = html.replace('</title>', '</title>\n<meta name="claude:search" content="A host preview of an eleven-stage puzzle hunt. The host jumps between puzzles, sees each answer, tries the hints and lockouts, and checks what is still needed.">');
  return { html, missing, C, answers };
}

const live = await bundle(false), prev = await bundle(true);
mkdirSync(at('docs'), { recursive: true });
writeFileSync(at('docs/index.html'), live.html);
writeFileSync(at('docs/.nojekyll'), '');
writeFileSync(at('private/preview.html'), prev.html);

const base = live.C.baseUrl, url = n => n ? `${base}#${n}.${norm(X.qr[n])}` : base;
const qr = t => QR.toString(t, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
const cards = [];
for (let n = 1; n <= 11; n++) if (n !== 2) cards.push(`<div class="card"><h2>${n === 1 ? 'Hi, handsome.' : n}</h2>${await qr(url(n === 1 ? 0 : n))}<p>${n === 1 ? 'Scan me.' : `You found it. Scan it.<br><b>${X.qr[n]}</b>`}</p><small>${live.C.hiding[n]}</small></div>`);
writeFileSync(at('private/cards.html'), `<!DOCTYPE html><meta charset="utf-8"><title>Hunt host kit</title><style>@page{size:letter;margin:12mm}body{font:14px/1.45 "Libre Franklin",Helvetica,sans-serif;color:#13263d;margin:0}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8mm}.card{border:1px dashed #889;padding:6mm;text-align:center;break-inside:avoid;background:#fff}.card h2{margin:0 0 4mm;font-size:22px}.card svg{width:36mm;height:36mm;display:block;margin:auto}.card p{margin:3mm 0}.card small{display:block;border-top:1px dashed #889;padding-top:2mm;color:#667}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #bbb;padding:6px 8px;text-align:left;vertical-align:top}section{break-before:page}</style>
<h1>QR notes</h1>${live.C.baseUrlLive ? '' : `<p style="border:2px solid #b5482a;padding:3mm;color:#8e2f18"><b>Draft. Do not print yet.</b> These codes point to ${base}, which is not online.</p>`}<p>Cut along the dashed box and trim off the line under each code: it tells you where that note goes. Test every code before you hide it.</p><div class="grid">${cards.join('')}</div>
<section><h1>What you set up by hand</h1><div class="grid" style="grid-template-columns:1fr 1fr"><div class="card"><h2>Card for the waterproof box</h2><p>You found it.</p><p style="font-size:26px;letter-spacing:.08em"><b>${live.C.props.field}</b></p><small>Put this and the keepsake in the red box, next to the tree. Spot: ${live.C.props.spot}. Check that you’re allowed to leave it there.</small></div><div class="card"><h2>Card for his sister-in-law</h2><p>When he calls and asks for the number, tell him:</p><p style="font-size:26px;letter-spacing:.08em"><b>${live.C.props.sister}</b></p><p>Don’t offer it. Don’t say what it’s for.</p><small>Text or hand her this before the hunt starts.</small></div></div><p>At the bar he asks for <b>${live.C.props.askFor}</b>. That person needs the final envelope, and should only hand it over when he asks for them by name.</p></section>
<section><h1>Answer sheet, for your eyes only</h1><p>Release code, if he locks himself out: <b>${X.release}</b>. Lockouts last ${live.C.lockHours} hours.</p>
<table><tr><th>#</th><th>Answer</th><th>Piece</th><th>Where the note goes</th></tr>${live.C.stages.map(s => `<tr><td>${s.n}</td><td>${live.missing.some(m => m.n === s.n && /answer|coordinates/i.test(m.what)) ? 'Not set yet' : live.answers[s.n].join(', then ')}</td><td><b>${s.reward.piece}</b></td><td>${live.C.hiding[s.n]}</td></tr>`).join('')}</table>
<h2>Reading order</h2><p>${live.C.final.rows.map(r => r.join(' ')).join(' / ')} spells <b>${live.C.final.rows.map(r => r.map(k => live.C.stages[k - 1].reward.piece).join('')).join(' ')}</b></p>
<h2>Before he starts</h2><ul>${live.C.todo.map(x => `<li>${x}</li>`).join('')}${prev.missing.map(m => `<li>${m.n > 11 ? 'Ending' : 'Puzzle ' + m.n}: ${m.what}</li>`).join('')}</ul></section>`);

console.log(`docs/index.html ${(live.html.length / 1024).toFixed(0)} KB, open stages: ${Object.keys(JSON.parse(JSON.stringify(live.C.stages.filter(s => !live.missing.some(m => m.n === s.n)).map(s => s.n)))).length} of 11`);
for (const m of prev.missing) console.log(`  needed, ${m.n > 11 ? 'ending' : 'puzzle ' + m.n}: ${m.what}`);
