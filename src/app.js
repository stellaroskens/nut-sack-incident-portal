(() => {
const H = window.HUNT, P = window.PREVIEW, KEY = P ? 'hunt.preview' : 'hunt.v1';
const $ = (s, el = document) => el.querySelector(s);
const view = $('#view');
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const enc = new TextEncoder(), dec = new TextDecoder();
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
// Must match norm() in tools/build.mjs.
const norm = s => String(s).normalize('NFKD').toUpperCase().replace(/[^A-Z0-9]/g, '');

/* ---- progress, kept on this phone ---- */
const blank = () => ({ qr: {}, solved: {}, stage: {}, slots: {}, miss: {}, until: {}, hints: {}, help: {}, said: {}, when: {} });
let S = blank();
try { S = Object.assign(blank(), JSON.parse(localStorage.getItem(KEY) || '{}')); } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} count(); };
const count = () => { $('#count').textContent = Object.values(S.slots).filter(Boolean).length + '/11'; };

/* ---- locks: nothing readable is in the page source ---- */
async function derive(pass, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(salt), iterations: H.iter }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}
async function open(key, box) {
  try {
    const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(box.iv) }, key, bytes(box.ct));
    return JSON.parse(dec.decode(raw));
  } catch { return null; }
}
/* A lock has one box and several doors. Each door is opened by one accepted answer
   and holds either the key to the box or a nudge for a near miss. */
async function tryLock(lock, pass) {
  const key = await derive(pass, lock.salt);
  for (const d of lock.doors) {
    const got = await open(key, d);
    if (!got) continue;
    if (got.near) return got;
    const k = await crypto.subtle.importKey('raw', bytes(got.k), 'AES-GCM', false, ['decrypt']);
    return { open: await open(k, lock.box) };
  }
  return null;
}

/* ---- routing ---- */
let turn = 0;
function go(name) { if (location.hash === '#' + name) route(); else location.hash = name; }
function paint(cls, html) {
  document.documentElement.className = cls + (P ? ' previewing' : '');
  view.innerHTML = html;
  $('#key-link').hidden = false;
}
function slotLink() {
  const q = new URLSearchParams(location.search.slice(1) || (location.hash.split('?')[1] || ''));
  const n = +q.get('slot'), v = (q.get('value') || '').toUpperCase();
  if (n >= 1 && n <= 11 && /^[A-Z0-9]$/.test(v)) {
    S.slots[n] = v;
    save();
    history.replaceState(null, '', location.pathname + '#key');
  }
}
async function route() {
  const my = ++turn;
  slotLink();
  const h = location.hash.slice(1).split('?')[0];
  scrollTo(0, 0);
  if (P) setTimeout(host);
  const m = h.match(/^(\d{1,2})(?:\.([A-Za-z0-9]+))?$/);
  if (m && +m[1] >= 1 && +m[1] <= 11) {
    const n = +m[1];
    if (m[2]) { S.qr[n] = norm(m[2]); save(); history.replaceState(null, '', '#' + n); }
    await stage(n, my);
  } else if (h === 'key') await master(my);
  else home();
}

/* ---- welcome ---- */
function home() {
  const last = Math.max(0, ...Object.keys(S.solved).map(Number));
  paint('home', H.welcome.replace('<!--begin-->', `<p class="go2"><a class="btn" href="#1">${last ? 'Back to puzzle 1' : 'Begin the hunt'}</a><a class="btn quiet" href="#key">Open the Master Key</a></p>`));
}

/* ---- one puzzle, one page ---- */
async function stage(n, my) {
  const lock = H.stages[n];
  const no = `<p class="no" aria-label="Puzzle ${n} of 11">${String(n).padStart(2, '0')}</p>`;
  if (!lock) return paint('s' + n, no + `<h1>Not open yet</h1><p>This part of the hunt is still being set. Come back to it.</p>`);
  let page = null;
  if (n === 1 || S.qr[n]) {
    paint('s' + n, no + '<p class="mut">Opening…</p>');
    page = (await tryLock(lock, n === 1 ? 'START' : S.qr[n]))?.open;
    if (my !== turn) return;
  }
  if (page) return puzzle(n, page, my);
  paint('home', no + `<h1>You have to find this one</h1><p class="lede">Scan the code on note ${n}, or type the letters printed under it.</p>
    <form id="gate" class="panel narrow"><label for="gate-code">Note code</label><input id="gate-code" autocomplete="off" autocapitalize="characters" spellcheck="false">
    <p class="msg" id="gate-msg"></p><button class="wide">Unlock</button></form>`);
  $('#gate').onsubmit = async e => {
    e.preventDefault();
    const code = $('#gate-code').value;
    if (!norm(code)) return;
    const got = (await tryLock(lock, norm(code)))?.open;
    if (my !== turn) return;
    if (got) { S.qr[n] = norm(code); save(); puzzle(n, got, my); }
    else $('#gate-msg').textContent = `That code doesn’t open this page. Check it against note ${n}.`;
  };
}

/* A page is a list of parts. Most have one; a part's lock reveals the next part, and the last reveals the reward. */
async function puzzle(n, page, my) {
  const no = `<p class="no" aria-label="Puzzle ${n} of 11">${String(n).padStart(2, '0')}</p>`;
  paint('s' + n + (page.solo ? ' solo' : ''), no + page.html + '<div id="part"></div><div id="done"></div>');
  steps();
  let part = page.part, i = 0;
  const saved = S.solved[n] || S.stage[n] || [], said = S.said[n] || [];
  while (part) {
    const el = document.createElement('div');
    $('#part').append(el);
    let got = null;
    if (saved[i]) got = (await tryLock(part.lock, saved[i]))?.open;
    if (my !== turn) return;
    if (got) { done1(el, part, said[i] || saved[i]); }
    else got = await ask(n, part, el, my, i);
    if (my !== turn) return;
    i++;
    if (got.reward) return reward(n, got.reward);
    part = got.part;
  }
}
// A finished step keeps its clue and the answer he gave: a later puzzle sends him back for them.
function done1(el, part, said) { el.className = 'part was'; el.innerHTML = `${part.html}<p class="said">You answered <b>${esc(said)}</b></p>`; }

const MISSES = 3;
function ask(n, part, el, my, i) {
  return new Promise(done => {
    const id = n + '.' + i;
    el.className = 'part' + (part.html ? '' : ' bare');
    el.innerHTML = `${part.html ? `<div class="clue">${part.html}</div>` : ''}<div class="reply"><form class="panel"><label for="answer">${part.label}</label>
      <input id="answer" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="${part.placeholder || 'Your answer'}">
      <p class="msg" id="msg" role="alert"></p><button class="wide">${part.button || 'Submit'}</button><p class="tries"></p></form>
      <div id="hints"></div></div>`;
    const form = $('form', el), input = $('#answer', el), msg = $('#msg', el), btn = $('button', form);
    const left = () => MISSES - (S.miss[id] || 0);
    const dots = () => { $('.tries', el).innerHTML = Array.from({ length: MISSES }, (_, k) => part.heads ? `<img class="${k < left() ? '' : 'off'}" src="${part.heads[k]}" alt="">` : `<i class="${k < left() ? '' : 'off'}"></i>`).join('') + `<span>${left()} ${left() === 1 ? 'try' : 'tries'} left</span>`; };
    // Hints only open once a third miss has sealed the puzzle, and he has to ask for each one.
    const hints = () => {
      const box = $('#hints', el), shown = S.hints[id] || 0, list = part.hints || [];
      if (!S.help[id]) return;
      box.innerHTML = list.slice(0, shown).map(h => `<div class="hint">${h}</div>`).join('') +
        (shown < list.length ? `<button class="quiet" type="button">${shown ? 'Need another hint?' : 'Need a hint?'}</button>` : '');
      const b = $('button', box);
      if (b) b.onclick = () => { S.hints[id] = shown + 1; save(); hints(); };
    };
    const sealed = () => {
      form.hidden = true; S.help[id] = true; save(); hints();
      const box = document.createElement('div');
      box.className = 'panel';
      box.innerHTML = `<h2>${part.sealed || 'Locked out'}</h2><p>That was three. You can try this one again in</p><p class="count" role="timer"></p><p>Every other puzzle is still open.</p>
        <form id="release"><label for="release-code">Or have a release code?</label><input id="release-code" autocomplete="off"><p class="msg"></p><button class="quiet">Release</button></form>`;
      form.after(box);
      const reopen = () => { clearInterval(t); delete S.until[id]; S.miss[id] = 0; save(); box.remove(); form.hidden = false; msg.textContent = ''; dots(); };
      const tick = () => {
        if (my !== turn) return clearInterval(t);
        const ms = (S.until[id] || 0) - Date.now();
        if (ms <= 0) return reopen();
        const s = Math.ceil(ms / 1000);
        $('.count', box).textContent = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((v, k) => k ? String(v).padStart(2, '0') : v).join(':');
      };
      const t = setInterval(tick, 500);
      tick();
      $('#release', box).onsubmit = async e => {
        e.preventDefault();
        if ((await tryLock(H.release, norm($('#release-code', box).value)))?.open) reopen();
        else $('.msg', box).textContent = 'Nice try.';
      };
    };
    form.onsubmit = async e => {
      e.preventDefault();
      const a = norm(input.value);
      if (!a || btn.disabled) return;
      btn.disabled = true; msg.textContent = '';
      const got = await tryLock(part.lock, a);
      btn.disabled = false;
      if (my !== turn) return;
      if (got?.near) { msg.className = 'msg near'; msg.textContent = got.near; return; }
      if (got?.open) {
        (S.stage[n] ||= [])[i] = a;
        (S.said[n] ||= [])[i] = input.value.trim();
        if (got.open.reward) { S.solved[n] = S.stage[n]; S.when[n] ||= Date.now(); }
        save(); done1(el, part, input.value.trim()); steps();
        $('#say').textContent = 'Correct';
        return done(got.open);
      }
      S.miss[id] = (S.miss[id] || 0) + 1;
      form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake');
      if (left() <= 0) { S.until[id] = Date.now() + H.lockHours * 3600000; save(); sealed(); }
      else { save(); msg.className = 'msg wrong'; msg.innerHTML = `${part.wrongTitle ? `<strong>${part.wrongTitle}</strong>` : ''}${part.wrong || 'No. Look again.'}`; dots(); input.select(); }
    };
    dots(); hints();
    if (S.until[id]) sealed();
  });
}

function reward(n, r) {
  const fresh = !S.slots[n] || S.slots[n] !== r.piece;
  S.slots[n] = r.piece;
  save();
  const el = $('#done');
  el.innerHTML = `<section class="panel win"><h2 tabindex="-1">${r.title}</h2>${r.html || ''}
    <div class="piece"><b>${esc(r.piece)}</b><p>This is piece ${n}. It’s already in slot ${n} of your <a href="#key">Master Key</a>.</p></div></section>
    ${r.next ? `<section class="panel riddle"><h2>Where to look next</h2>${r.next}</section>` : ''}
    ${r.link ? `<p class="onward"><a class="btn" href="#2.${esc(norm(r.link))}">Next puzzle</a></p>` : ''}
    ${(r.next || r.link) && Object.keys(S.solved).length < 11 ? '' : '<p class="onward"><a class="btn" href="#key">Open the Master Key</a></p>'}`;
  const d = $('[data-when]', el);
  if (d) d.textContent = new Date(S.when[n] || Date.now()).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  if (fresh) $('h2', el).focus();
}

/* multi-page story: sections marked .step are shown one at a time */
function steps() {
  const all = [...view.querySelectorAll('.step')];
  if (!all.length) return;
  const show = k => { all.forEach((s, j) => { s.hidden = j !== k; }); $('#part').hidden = $('#done').hidden = k !== all.length - 1; };
  view.querySelectorAll('[data-to]').forEach(b => { b.onclick = () => { show(+b.dataset.to); scrollTo(0, 0); }; });
  show(all.findIndex(s => !s.hidden) > 0 ? all.findIndex(s => !s.hidden) : 0);
}

/* ---- Master Key ---- */
async function master(my) {
  const n = Object.values(S.slots).filter(Boolean).length;
  let fin = null;
  // The eleven pieces are themselves the key, so order of play doesn't matter.
  if (n === 11 && H.final) fin = (await tryLock(H.final, Array.from({ length: 11 }, (_, i) => S.slots[i + 1]).join('')))?.open;
  if (my !== turn) return;
  paint(fin ? 'final' : 'key', `<div class="keyhead"><p class="tag">Restricted archive // Personal clearance only</p><h1>${fin ? 'Final clearance' : 'The Master Key'}</h1>
    ${fin ? '' : '<p>Every solved puzzle earns one piece. Record each exactly where it belongs.</p><p class="mut">Eleven pieces. No rearranging. No guessing ahead. When the time comes, you’ll be told what to do with them.</p>'}${n === 11 && !fin && H.final ? '<p class="msg">All eleven are in, but at least one isn’t what you earned. Open your case files and compare.</p>' : ''}</div>
    <div id="final"></div>
    <section class="panel"><p class="row"><span>Key assembly progress</span><b>${n} / 11</b></p><div class="bar"><i style="width:${n / 11 * 100}%"></i></div></section>
    <section class="panel"><h2>Key assembly</h2><p class="mut">One character per numbered position.</p><div class="slots">${Array.from({ length: 11 }, (_, i) => `<label for="slot-${i + 1}">${String(i + 1).padStart(2, '0')}<input id="slot-${i + 1}" data-n="${i + 1}" maxlength="1" autocomplete="off" autocapitalize="characters" class="${S.slots[i + 1] ? 'got' : ''}" value="${esc(S.slots[i + 1] || '')}"></label>`).join('')}</div>
    <p class="mut" style="margin:16px 0 0">Pieces land here on their own. If one is missing, type it in.</p></section>
    <section class="panel"><h2>Case files</h2><p class="mut">Every note you’ve found stays open, solved or not.</p><div class="files">${Array.from({ length: 11 }, (_, i) => i + 1).filter(k => k === 1 || S.qr[k]).map(k => `<a class="btn ${S.solved[k] ? '' : 'todo'}" href="#${k}">${k}${S.solved[k] ? ' solved' : ' open'}</a>`).join('')}</div></section>`);
  const draw = () => {
    if (!fin) return;
    $('#final').innerHTML = `<section class="panel">${fin.intro}${fin.rows.map(r => `<div class="dec">${r.map((k, j) => `<span>${k}<b style="animation-delay:${j * .15}s">${esc(S.slots[k] || '?')}</b></span>`).join('')}</div>`).join('')}
      ${fin.outro}</section>`;
  };
  draw();
  view.querySelectorAll('.slots input').forEach(el => {
    el.oninput = () => {
      el.value = el.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      S.slots[el.dataset.n] = el.value; el.classList.toggle('got', !!el.value); save(); draw();
      const c = Object.values(S.slots).filter(Boolean).length;
      $('.bar i').style.width = c / 11 * 100 + '%'; $('.row b').textContent = c + ' / 11';
      if (c === 11) route();
    };
  });
}

/* ---- the host's preview bar. Never present in the published hunt. ---- */
function host() {
  let bar = $('#host');
  if (!bar) { bar = document.createElement('div'); bar.id = 'host'; document.body.append(bar); }
  const h = location.hash.slice(1), n = +h || 0;
  bar.innerHTML = `<span>${n ? `Host view. Answer: <b>${P.answers[n].map(esc).join(', then ')}</b>` : 'Host view. Jump anywhere; answers show here.'}</span>
    <select id="jump" aria-label="Jump to"><option value="home">Welcome</option>${Array.from({ length: 11 }, (_, i) => `<option value="${i + 1}">Puzzle ${i + 1}</option>`).join('')}<option value="key">Master Key</option></select>
    ${n ? '<button id="solve">Solve it</button>' : ''}<button id="wipe">Start over</button>`;
  $('#jump').value = n || (h === 'key' ? 'key' : 'home');
  $('#jump').onchange = e => { go(e.target.value); };
  if (n) $('#solve').onclick = () => { S.solved[n] = S.stage[n] = P.answers[n].map(norm); S.said[n] = P.answers[n]; S.when[n] ||= Date.now(); save(); route(); };
  $('#wipe').onclick = () => { S = blank(); arm(); save(); go('home'); };
}
const arm = () => { for (let n = 1; n <= 11; n++) S.qr[n] = norm(P.qr[n]); };
if (P) arm();
addEventListener('hashchange', route);
count(); route();
})();
