'use strict';
const $ = s => document.querySelector(s), app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
// Elke klank krijgt zijn romaji mee voor de tooltip
const letter = (html, r) => `<span class="l" data-r="${esc(r)}">${html}</span>`;
const letters = (s, zin) => klanken(s).map(k => !isKana(k) ? esc(k) : letter(esc(k), zin && k === 'は' ? 'ha / wa' : zin && k === 'へ' ? 'he / e' : k === 'を' || k === 'ヲ' ? 'o (wo)' : romaji(k) || 'kleine tsu')).join('');
const woord = (jp, kana) => !kana ? esc(jp) : verdeel(jp, kana).map(([t, k]) => isKana(t) ? letters(t) : letter(esc(t), romaji(k))).join('');
const FURI = / ?([^\s\[\]ぁ-ヿ、。]+)\[([^\]]+)\]/g;
function ruby(s) {
  let out = '', at = 0;
  for (const m of s.matchAll(FURI)) { out += letters(s.slice(at, m.index), true) + letter(`<ruby>${esc(m[1])}<rt>${esc(m[2])}</rt></ruby>`, romaji(m[2])); at = m.index + m[0].length; }
  return out + letters(s.slice(at), true);
}
const today = () => { const d = new Date(Date.now() - 4 * 36e5); return Math.floor((d.getTime() - d.getTimezoneOffset() * 6e4) / 864e5); }; // dag start om 4u

// ---------- opslag ----------
let db;
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const store = (n, w) => db.transaction(n, w ? 'readwrite' : 'readonly').objectStore(n);
const done = s => new Promise((ok, no) => { s.transaction.oncomplete = ok; s.transaction.onerror = s.transaction.onabort = () => no(s.transaction.error); });
async function openDb() {
  const r = indexedDB.open('kotoba', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('decks', { keyPath: 'id' }); r.result.createObjectStore('prog'); r.result.createObjectStore('kv'); };
  db = await req(r);
}
let flash = '', decks = [], prog = {}, set = { nieuw: 10, klank: true, zin: true, tempo: 0.85, kana: { h: ['basis'], k: ['basis'] } }, stat = { day: 0, done: 0, nieuw: {}, streak: 0, last: 0 };
const save = (k, v) => { const s = store('kv', 1); s.put(v, k); return done(s); };
const saveDeck = d => { const s = store('decks', 1); s.put(d); return done(s); };
async function load() {
  decks = await req(store('decks').getAll());
  const s = store('prog'), [k, v] = await Promise.all([req(s.getAllKeys()), req(s.getAll())]);
  prog = Object.fromEntries(k.map((x, i) => [x, v[i]]));
  Object.assign(set, await req(store('kv').get('set'))); Object.assign(stat, await req(store('kv').get('stat')));
  if (!(await req(store('kv').get('core')))) {   // ingebouwd deck, één keer inladen
    try {
      const rows = await (await fetch('core2000.json')).json();
      const d = { id: 'core2000', name: 'Core 2000', at: 0, notes: rows.map(([id, jp, kana, nl, en, zin, zinNl]) => ({ id, jp, kana, nl, en, zin, zinNl })) };
      await saveDeck(d); await save('core', 1); decks.push(d);
    } catch (e) { console.error(e); flash = 'Core 2000 kon niet laden. Controleer je internet en open de app opnieuw.'; }
  }
  decks.sort((a, b) => a.at - b.at);
  if (!Object.keys(opnames).length) opnames = await fetch('audio.json').then(r => r.json()).catch(() => ({}));
}
const rollDay = () => { if (stat.day !== today()) { stat.day = today(); stat.done = 0; stat.nieuw = {}; } };

// ---------- kaarten ----------
const betekenis = n => [n.nl, n.en].filter(Boolean).join('; ');   // Nederlands en Engels tellen allebei
function kanaCards(sc) {
  const g = set.kana[sc], out = [];
  for (const k of ['basis', 'klank', 'combi']) if (g.includes(k)) for (const c of kanaRows(k, sc).flat()) if (c) out.push(c);
  if (g.includes('lijkt')) for (const c of kanaRows('basis', sc).flat()) if (c && LIJKT[sc].includes(c.k) && !out.some(o => o.k === c.k)) out.push(c);
  return out.map(c => ({ key: `kana:${c.k}`, type: 'k', jp: c.k, kana: c.k, ro: c.r }));
}
const deckCards = (d, m) => d.notes.filter(n => m === 'r' ? n.kana : n.nl || n.en).map(n => ({ ...n, key: `${d.id}:${n.id}:${m}`, type: m, ro: n.kana ? romaji(n.kana) : '' }));
// bron: '@h'/'@k' voor kana, 'deckid|m' voor vertalen, '|r' romaji, '|o' omgekeerd
const cardsOf = src => src[0] === '@' ? kanaCards(src[1]) : deckCards(decks.find(d => d.id === src.split('|')[0]), src.split('|')[1]);
function plan(src) {
  rollDay(); const t = today(), all = cardsOf(src);
  const due = all.filter(c => prog[c.key] && prog[c.key].d <= t);
  const fresh = all.filter(c => !prog[c.key]).slice(0, Math.max(0, set.nieuw - (stat.nieuw[src] || 0)));
  return { all, due, fresh };
}
// Vereenvoudigde SM-2, zoals Anki. g: 0 opnieuw, 1 moeilijk, 2 goed, 3 makkelijk
function next(p, g) {
  const { i = 0, e = 2.5, n = 0, l = 0 } = p || {};
  if (g === 0) return { i: 0, e: Math.max(1.3, e - .2), d: today(), n: n + 1, l: l + 1 };
  const goed = i === 0 ? 1 : i === 1 ? 3 : Math.round(i * e);
  const iv = g === 1 ? (i ? Math.min(goed, Math.ceil(i * 1.2)) : 1) : g === 2 ? goed : i === 0 ? 4 : Math.round(goed * 1.3);
  return { i: Math.min(iv, 3650), e: Math.max(1.3, e + [0, -.15, 0, .15][g]), d: today() + Math.min(iv, 3650), n: n + 1, l };
}

// ---------- spraak ----------
let toastT, stem;
function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 6000); }
function say(t) {   // stem van het toestel: voor kana en zelf geïmporteerde decks
  if (!t) return;
  if (!window.speechSynthesis) return toast('Deze browser kan geen Japans uitspreken.');
  speler.pause();
  const u = stem = new SpeechSynthesisUtterance(t.replace(FURI, '$1')); u.lang = 'ja-JP'; u.rate = +set.tempo;
  const V = speechSynthesis.getVoices().filter(v => /^ja/i.test(v.lang)), v = V.find(v => /google|kyoko|o-ren|nanami|siri/i.test(v.name)) || V[0]; if (v) u.voice = v;
  let ok = false; u.onstart = u.onend = () => { ok = true; };
  const go = () => { if (stem === u) speechSynthesis.speak(u); };
  // Chrome laat een zin vallen als je meteen na cancel() spreekt
  if (speechSynthesis.speaking || speechSynthesis.pending) { speechSynthesis.cancel(); setTimeout(go, 120); } else go();
  setTimeout(() => { if (!ok && stem === u) { speechSynthesis.cancel(); toast('De stem van deze browser reageert niet. Probeer de app in Chrome of Safari.'); } }, 3500);
}
// Echte opnames uit Core 2000, per 50 woorden gebundeld in audio/N.bin
const speler = new Audio(), packs = {}; let opnames = {}, speelt = 0;
const pack = n => packs[n] ??= fetch(`audio/${n}.bin`).then(r => { if (!r.ok) throw Error(r.status); return r.arrayBuffer(); }).then(b => packs[n].data = b).catch(e => { delete packs[n]; throw e; });
const laadVoor = c => { const o = c && opnames[c.id]; if (o) pack(o[0]).catch(() => {}); };
async function hoor(c, k) {
  const o = opnames[c.id], [at, len] = !o ? [0, 0] : k === 'w' ? [o[1], o[2]] : [o[3], o[4]], nr = ++speelt;
  if (!len) return say(k === 'w' ? c.kana || c.jp : c.zin);
  try {
    const p = pack(o[0]), buf = p.data || await p; if (nr !== speelt) return;   // al geladen: meteen afspelen, anders weigert iPhone
    window.speechSynthesis?.cancel(); stem = null;
    if (speler.src) URL.revokeObjectURL(speler.src);
    speler.src = URL.createObjectURL(new Blob([new Uint8Array(buf, at, len)], { type: 'audio/aac' }));
    speler.defaultPlaybackRate = speler.playbackRate = { .6: .7, .85: .9, 1: 1 }[set.tempo] || 1;
    await speler.play();
  } catch (e) {
    if (e.name === 'AbortError') return;
    console.warn(e); toast(e.name === 'NotAllowedError' ? 'Tik nog eens op Luister om het geluid te starten.' : 'De opname kon niet laden. Controleer je internet.');
  }
}
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
function listen() {
  const c = S.card, out = m => { if (S?.card === c) { S.heard = m; const e = $('#heard'); if (e) e.innerHTML = m; } };
  const r = new SR(); r.lang = 'ja-JP'; r.maxAlternatives = 5; r.interimResults = false;
  const cl = s => toHira(s.replace(/[\s、。！？!?・]/g, ''));
  let got = false;
  r.onresult = e => { got = true; const a = [...e.results[0]].map(x => x.transcript), ok = a.some(x => cl(x) === cl(c.jp) || cl(x) === cl(c.kana || ''));
    out(ok ? '<b class="ok">Goed uitgesproken!</b>' : `Ik verstond: <span lang="ja">${esc(a[0])}</span>. Luister en probeer nog eens.`); };
  r.onerror = e => { got = true; out(e.error === 'not-allowed' ? 'Geef de browser toegang tot je microfoon.' : 'Ik verstond niets. Probeer nog eens.'); };
  r.onend = () => { if (!got) out('Ik verstond niets. Probeer nog eens.'); };
  speler.pause(); window.speechSynthesis?.cancel(); out('Ik luister… zeg het woord.');
  try { r.start(); } catch { out('Spraakherkenning werkt niet in deze browser.'); }
}

// ---------- schermen ----------
let view = 'home', S = null, I = null, showRo = true, tab = 'h';
function render() {
  tip(null);
  $('#nav').hidden = !!S; $('#nav').style.display = S ? 'none' : '';
  $('#nav').innerHTML = [['home', 'Woorden'], ['tabel', 'Kana'], ['extra', 'Extra'], ['inst', 'Instellingen']].map(([v, t]) => `<button data-a="go" data-v="${v}" ${view === v ? 'aria-current="page"' : ''}>${t}</button>`).join('');
  app.innerHTML = S ? quiz() : { home, tabel, extra, inst, import: importView }[view]();
  flash = '';
}
const startBtn = (src, p) => { const n = p.due.length + p.fresh.length;
  return `<div class="row"><button class="btn main grow" data-a="start" data-src="${esc(src)}" ${n ? '' : 'disabled'}>${n ? `Start (${n})` : 'Klaar voor vandaag'}</button><button class="btn" data-a="vrij" data-src="${esc(src)}" ${p.all.length ? '' : 'disabled'}>Vrij oefenen</button></div>`; };
const counts = p => `${p.due.length} te herhalen, ${p.fresh.length} nieuw. ${p.all.filter(c => prog[c.key]).length} van ${p.all.length} gezien.`;
const kanaCard = (sc, naam, ch) => { const p = plan('@' + sc); return `<section class="card"><div class="row"><div class="big" lang="ja">${ch}</div><div class="grow"><div class="name">${naam} oefenen</div><div class="soft">${counts(p)}</div></div></div>
    <div class="chips">${[['basis', 'Basis'], ['klank', 'Met streepjes ゛゜'], ['combi', 'Combinaties'], ['lijkt', 'Lijken op elkaar']].map(([k, t]) => `<button class="chip" data-a="groep" data-sc="${sc}" data-g="${k}" aria-pressed="${set.kana[sc].includes(k)}">${t}</button>`).join('')}</div>${startBtn('@' + sc, p)}</section>`; };
function home() {
  rollDay(); const live = stat.last >= today() - 1 ? stat.streak : 0;
  return `<h1>Kotoba <span lang="ja">言葉</span></h1><p class="soft">Vandaag ${stat.done} ${stat.done === 1 ? 'kaart' : 'kaarten'} geoefend. ${live ? `Reeks: ${live} ${live === 1 ? 'dag' : 'dagen'}.` : ''}</p>${flash ? `<p role="status">${esc(flash)}</p>` : ''}
  <h2>Japans vertalen</h2><p class="soft">Je ziet het Japanse woord en typt de vertaling, in het Nederlands of Engels.</p>${decks.map(d => { const src = d.id + '|m', p = plan(src); return `<section class="card"><div class="name">${esc(d.name)}</div><p class="soft">${counts(p)}</p>${startBtn(src, p)}</section>`; }).join('') || '<p class="soft">Je hebt geen deck. Voeg er een toe bij Instellingen.</p>'}`;
}
function extra() {
  return `<h1>Extra</h1><p class="soft">Andere manieren om dezelfde woorden te oefenen. Dit telt apart van je gewone herhalingen.</p>${decks.map(d => `<h2>${esc(d.name)}</h2>${[['o', 'Omgekeerd', 'Je ziet de vertaling en typt het Japans, in romaji of kana.'], ['r', 'Uitspraak', 'Je ziet het Japans en typt de romaji.']].map(([m, t, u]) => { const src = d.id + '|' + m, p = plan(src); return `<section class="card"><div class="name">${t}</div><p class="soft">${u}</p><p class="soft">${counts(p)}</p>${startBtn(src, p)}</section>`; }).join('')}`).join('')}`;
}
function tabel() {
  const lvl = k => { const p = prog['kana:' + k]; return !p ? '' : p.i >= 7 ? 'l2' : p.i >= 1 ? 'l1' : ''; };
  return `<h1>Kana</h1><div class="chips"><button class="chip" data-a="tab" data-t="h" aria-pressed="${tab === 'h'}">Hiragana</button><button class="chip" data-a="tab" data-t="k" aria-pressed="${tab === 'k'}">Katakana</button></div>
  ${tab === 'h' ? kanaCard('h', 'Hiragana', 'あ') : kanaCard('k', 'Katakana', 'ア')}
  <h2>Tabel</h2><p class="soft">Tik op een teken om het te horen. Hoe sterker gekleurd, hoe beter je het kent.</p><button class="chip" data-a="ro" aria-pressed="${showRo}">Romaji tonen</button>
  ${[['basis', 'Basis'], ['klank', 'Met streepjes'], ['combi', 'Combinaties']].map(([g, t]) => `<h2>${t}</h2><div class="table ${g === 'combi' ? 'c3' : ''}">${kanaRows(g, tab).flat().map(c => c ? `<button class="cell ${lvl(c.k)}" data-a="say" data-t="${c.k}"><span lang="ja" class="l" data-r="${c.r}">${c.k}</span>${showRo ? `<small>${c.r}</small>` : ''}</button>` : '<span></span>').join('')}</div>`).join('')}`;
}
function inst() {
  const chk = (k, t) => `<label class="check"><input type="checkbox" data-set="${k}" ${set[k] ? 'checked' : ''}> ${t}</label>`;
  return `<h1>Instellingen</h1>${flash ? `<p role="status">${esc(flash)}</p>` : ''}<div class="card">
  <label class="f">Nieuwe kaarten per dag, per oefening<input type="number" min="0" max="200" inputmode="numeric" data-set="nieuw" value="${set.nieuw}"></label>
  <label class="f">Spreeksnelheid<select data-set="tempo">${[[.6, 'Traag'], [.85, 'Rustig'], [1, 'Normaal']].map(([v, t]) => `<option value="${v}" ${+set.tempo === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
  ${chk('klank', 'Woord uitspreken na het antwoord')}${chk('zin', 'Voorbeeldzin tonen bij de vraag')}</div>
  <h2>Decks</h2>${decks.map(d => `<div class="row between"><span class="grow">${esc(d.name)} (${d.notes.length})</span><button class="btn text del" data-a="weg" data-id="${esc(d.id)}" aria-label="Verwijder ${esc(d.name)}">Verwijder</button></div>`).join('')}
  <button class="btn wide" data-a="kies">Ander Anki-deck importeren</button><p class="soft">Een .apkg uit Anki of AnkiWeb, of een .txt/.csv met kolommen.</p>
  <h2>Back-up</h2><p class="soft">Je voortgang staat alleen op dit toestel. Met een back-up zet je ze over naar je gsm of computer.</p>
  <div class="row"><button class="btn grow" data-a="backup">Back-up maken</button><button class="btn grow" data-a="terug">Back-up terugzetten</button></div>
  <h2>Op je gsm zetten</h2><p>iPhone: open de pagina in Safari, tik op Deel en kies "Zet op beginscherm".</p><p>Android: open het menu in Chrome en kies "Toevoegen aan startscherm".</p>
  <h2>Microfoon</h2><p class="soft">Bij "Zeg het hardop" kan je browser de opname voor herkenning naar Apple of Google sturen. De rest van de app stuurt niets door.</p>`;
}
const VELD = { jp: 'Japans (kanji)', kana: 'Hiragana/katakana', nl: 'Betekenis', zin: 'Voorbeeldzin', zinNl: 'Vertaling van de zin' };
const importNotes = () => I.types.flatMap((t, i) => t.on ? t.notes.map(n => toNote(n, t.map)).filter(n => n.jp && (n.nl || n.kana)) : []);
function importView() {
  if (I.err) return `<h1>Importeren mislukt</h1><p role="alert">${esc(I.err)}</p><div class="row"><button class="btn main" data-a="kies">Ander bestand kiezen</button><button class="btn" data-a="go" data-v="home">Terug</button></div>`;
  if (!I.types) return `<h1>Deck lezen…</h1><p class="soft">${esc(I.name)}</p>`;
  const n = importNotes();
  return `<h1>${esc(I.name)}</h1><p class="soft">Klopt dit voorbeeld? Kies anders hieronder de juiste velden.</p>
  ${I.types.map((t, i) => { const pv = t.notes.slice(0, 3).map(x => toNote(x, t.map)); return `<div class="card"><label class="check"><input type="checkbox" data-type="${i}" ${t.on ? 'checked' : ''}><span class="name">${esc(t.name)} (${t.notes.length})</span></label>
    ${t.on ? pv.map(x => `<div class="prev"><span lang="ja">${esc(x.jp)}</span> <span class="soft" lang="ja">${esc(x.kana)}</span><br>${esc(x.nl) || '<span class="bad">geen betekenis</span>'}${x.zin ? `<br><span class="soft" lang="ja">${ruby(x.zin)}</span>` : ''}</div>`).join('') +
    Object.entries(VELD).map(([k, l]) => `<label class="f">${l}<select data-map="${k}" data-ti="${i}"><option value="-1">(geen)</option>${t.fields.map((f, j) => `<option value="${j}" ${t.map[k] === j ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select></label>`).join('') : ''}</div>`; }).join('')}
  <div class="row"><button class="btn main grow" data-a="bewaar" ${n.length ? '' : 'disabled'}>${n.length} woorden importeren</button><button class="btn" data-a="go" data-v="home">Annuleer</button></div>`;
}

// ---------- oefenen ----------
// Vrij oefenen: eerst uit wat je al gezien hebt, anders de eerste kaarten van het deck
const vrijeKaarten = all => { const seen = all.filter(c => prog[c.key]); return shuffle(seen.length >= 5 ? seen : all.slice(0, 20)).slice(0, 20); };
function start(src, vrij) {
  const p = plan(src), q = vrij ? vrijeKaarten(p.all) : [...shuffle(p.due), ...p.fresh];
  S = { src, vrij, q, pool: p.all, total: q.length, ok: 0, n: 0 }; nextCard();
}
function nextCard() {
  S.card = S.q.shift(); Object.assign(S, { fout: 0, open: false, res: null, msg: '', heard: '', opts: null, last: '' });
  laadVoor(S.card); laadVoor(S.q[0]); render(); $('#in')?.focus({ preventScroll: true }); scrollTo(0, 0);
}
function check(v) {
  const c = S.card; let r;
  if (!v.trim()) { S.msg = 'Typ eerst je antwoord, of kies "Weet ik niet".'; return upd(v); }
  if (c.type === 'm') r = checkMeaning(v, betekenis(c));
  else if (/[ぁ-ヿ一-龯]/.test(v)) r = c.type === 'o' && [c.jp, c.kana].some(x => x && toHira(x.replace(/\s/g, '')) === toHira(v.replace(/\s/g, ''))) ? 'juist' : '';
  else r = c.kana ? checkRomaji(v, c.kana) : '';
  if (c.type === 'k' && r === 'lang') r = '';
  // Zelfde woord, andere betekenis in dit deck (bv. 円 = yen of cirkel): telt niet als fout
  if (!r && c.type === 'm' && S.pool.some(x => x.key !== c.key && x.jp === c.jp && (x.kana || '') === (c.kana || '') && checkMeaning(v, betekenis(x)))) {
    S.msg = 'Dat kan ook, maar hier is een andere betekenis bedoeld. Kijk naar de zin.'; return upd('', true); }
  if (r) { S.res = 'goed'; S.grade = S.fout ? 1 : 2; S.msg = `<b class="ok">Juist!</b>${r === 'typfout' ? ' Let op de spelling.' : r === 'lang' ? ' Let op de lange klinker.' : ''}`; return finish(v); }
  S.fout++;
  if (S.fout >= 3) return giveUp(v);
  const second = S.fout === 2; let h;
  if (c.type === 'k') {
    if (second) { S.opts = shuffle([c.ro, ...shuffle([...new Set(kanaRows(c.jp.length > 1 ? 'combi' : 'basis', 'h').flat().filter(Boolean).map(x => x.r))].filter(x => x !== c.ro)).slice(0, 3)]); h = 'Kies uit deze vier:'; }
    else h = /^[aiueo]$/.test(c.ro) ? 'Tip: het is een klinker.' : c.ro === 'n' ? 'Tip: dit is het enige teken zonder klinker.' : `Tip: het begint met <span class="hint">${c.ro.replace(/[aiueo]$/, '')}</span>`;
  } else {
    const a = c.type === 'm' ? (c.nl || c.en).replace(/[（(][^)）]*[)）]/g, '').split(/[,;\/]/).map(x => x.trim()).find(Boolean) || c.nl : c.ro || c.jp;
    h = `Tip: <span class="hint">${esc(mask(a, second))}</span>`;
  }
  S.msg = `<span class="bad">Niet juist.</span> ${h}`; upd('', true);
}
function giveUp(v = '') { S.res = 'fout'; S.grade = 0; S.msg = '<span class="bad">Het juiste antwoord is:</span>'; finish(v); }
function finish(v) { S.last = v; S.open = true; upd(v); if (set.klank) hoor(S.card, 'w'); }
function upd(v, shake) { render(); const i = $('#in'); if (i) { i.value = v; i.focus({ preventScroll: true }); if (shake) $('.answer').classList.add('fout'); } }
async function grade() {
  const c = S.card, g = S.grade; S.n++; if (S.res === 'goed' && !S.fout) S.ok++;
  rollDay(); stat.done++;
  if (stat.last !== today()) { stat.streak = stat.last === today() - 1 ? stat.streak + 1 : 1; stat.last = today(); }
  if (!S.vrij) {
    if (!prog[c.key]) stat.nieuw[S.src] = (stat.nieuw[S.src] || 0) + 1;
    prog[c.key] = next(prog[c.key], g); store('prog', 1).put(prog[c.key], c.key);
  }
  if (g === 0) { S.q.splice(Math.min(4, S.q.length), 0, c); S.total++; }
  save('stat', stat); nextCard();
}
function quiz() {
  const c = S.card;
  if (!c) return `<div class="card quiz"><div class="word" lang="ja">よくできました</div><p>Goed gedaan! ${S.ok} van de ${S.n} meteen juist.</p><button class="btn main wide" data-a="stop">Terug naar start</button></div>`;
  const hint = c.type === 'm' || S.res;   // bij romaji typen zou de tooltip het antwoord verklappen
  const j = c.type !== 'o' || S.res, soort = { k: 'Typ de romaji', r: 'Typ de romaji', m: 'Nederlands of Engels', o: 'Typ in romaji of kana' }[c.type];
  const roOk = c.ro && (c.type === 'm' || S.res), iv = g => { const p = next(prog[c.key], g); return g ? p.i + (p.i === 1 ? ' dag' : ' dagen') : 'straks'; };
  return `<div class="row"><button class="btn text" data-a="stop">Stop</button><div class="bar"><i style="width:${S.n / S.total * 100}%"></i></div><span class="soft">${S.n + 1}/${S.total}</span></div>
  <section class="card quiz">${c.type === 'o' ? `<div class="word nl">${esc(c.nl || c.en)}</div>` : ''}
  ${j ? `<div class="word ${c.jp.length > 6 ? 'long' : ''}" lang="ja">${hint ? woord(c.jp, c.kana) : esc(c.jp)}</div>${c.kana && c.kana !== c.jp ? `<div class="kana" lang="ja">${hint ? letters(c.kana) : esc(c.kana)}</div>` : ''}` : ''}
  ${roOk ? `<button class="spoil ${S.open ? 'open' : ''}" data-a="spoil">${S.open ? esc(c.ro) : 'Toon romaji'}</button>` : ''}
  ${c.zin && j && (set.zin || S.res) ? `<div class="zin"><span lang="ja">${hint ? ruby(c.zin) : esc(c.zin.replace(FURI, '$1'))}</span>${S.res && c.zinNl ? `<div class="soft">${esc(c.zinNl)}</div>` : ''}</div>` : ''}
  ${j ? `<div class="row" style="justify-content:center;margin-top:8px"><button class="btn text" data-a="hoor" data-k="w">Luister</button>${c.zin && (set.zin || S.res) ? `<button class="btn text" data-a="hoor" data-k="z">Luister zin</button>` : ''}${SR && c.type !== 'k' ? '<button class="btn text" data-a="mic">Zeg het hardop</button>' : ''}</div><div id="heard" class="soft" role="status">${S.heard}</div>` : ''}</section>
  <div class="tries" role="img" aria-label="${S.fout} van 3 fouten">${[0, 1, 2].map(i => `<i class="${i < S.fout ? 'x' : ''}"></i>`).join('')}</div>
  <div class="msg" role="status">${S.msg}${S.res ? `<div class="solution">${c.type === 'm' ? esc(c.nl || c.en) + (c.nl && c.en ? `<small>${esc(c.en)}</small>` : '') : esc(c.ro || c.jp)}</div>${c.type === 'r' ? `<div class="soft">${esc(c.nl || c.en)}</div>` : ''}` : ''}</div>
  <form class="answer ${S.res === 'goed' ? 'goed' : S.res ? 'fout' : ''}" id="form"><input id="in" aria-label="${soort}" placeholder="${soort}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="${S.res ? 'next' : 'done'}"><button class="btn main">${S.res ? 'Volgende' : 'Check'}</button></form>
  ${S.res ? `${S.vrij ? '' : `<p class="soft">Wanneer wil je deze kaart terugzien?</p><div class="grades">${['Opnieuw', 'Moeilijk', 'Goed', 'Makkelijk'].map((t, g) => `<button data-a="cijfer" data-g="${g}" aria-pressed="${S.grade === g}">${t}<small>${iv(g)}</small></button>`).join('')}</div>`}`
    : `${S.opts ? `<div class="grades">${S.opts.map(o => `<button data-a="optie" data-o="${o}">${o}</button>`).join('')}</div>` : ''}<button class="btn text wide" data-a="weetniet">Weet ik niet</button>`}`;
}

// ---------- acties ----------
async function importFile(f) {
  I = { name: f.name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim() }; view = 'import'; render();
  try {
    const zip = new Uint8Array(await f.slice(0, 2).arrayBuffer());
    I.types = zip[0] === 0x50 && zip[1] === 0x4b ? await readApkg(f) : readText(await f.text());
    if (!I.types.length) throw Error('Dit deck bevat geen kaarten.');
    I.types.forEach(t => { t.map = guessFields(t); t.on = t.map.jp >= 0; });
    if (!I.types.some(t => t.on)) I.types[0].on = true;
  } catch (e) { console.error(e); I.types = null; I.err = e.message; }
  render();
}
async function backup() {
  const data = JSON.stringify({ app: 'kotoba', v: 1, decks, prog, set, stat }), name = `kotoba-${new Date().toISOString().slice(0, 10)}.json`;
  const f = new File([data], name, { type: 'application/json' });
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
}
async function restore(f) {
  try {
    const b = JSON.parse(await f.text()); if (b.app !== 'kotoba' || !Array.isArray(b.decks) || !b.prog) throw 0;
    if (!confirm('Dit vervangt alle decks en voortgang op dit toestel. Doorgaan?')) return;
    const t = db.transaction(['decks', 'prog', 'kv'], 'readwrite'), D = t.objectStore('decks'), P = t.objectStore('prog'), K = t.objectStore('kv');
    D.clear(); P.clear(); b.decks.forEach(d => D.put(d)); for (const k in b.prog) P.put(b.prog[k], k);
    K.put(b.set, 'set'); K.put(b.stat, 'stat'); K.put(1, 'core');
    await new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = no; });
    await load(); view = 'home'; flash = 'Back-up teruggezet.';
  } catch { flash = 'Dit is geen geldige back-up van Kotoba. Er is niets gewijzigd.'; }
  render();
}
const A = {
  go: d => { view = d.v; render(); scrollTo(0, 0); }, start: d => start(d.src), vrij: d => start(d.src, true),
  stop: () => { S = null; speelt++; speler.pause(); window.speechSynthesis?.cancel(); render(); scrollTo(0, 0); },
  groep: d => { const g = set.kana[d.sc], i = g.indexOf(d.g); i < 0 ? g.push(d.g) : g.splice(i, 1); save('set', set); render(); },
  kies: () => $('#file').click(), terug: () => $('#restore').click(), backup,
  tab: d => { tab = d.t; render(); }, ro: () => { showRo = !showRo; render(); }, say: d => say(d.t), hoor: d => hoor(S.card, d.k), mic: listen,
  spoil: () => { S.open = !S.open; upd($('#in').value); }, weetniet: () => giveUp(), optie: d => check(d.o),
  cijfer: d => { S.grade = +d.g; grade(); },
  weg: async d => { const k = decks.find(x => x.id === d.id); if (!confirm(`"${k.name}" en je voortgang voor dit deck verwijderen? Dit kan je niet ongedaan maken.`)) return;
    const t = db.transaction(['decks', 'prog'], 'readwrite'); t.objectStore('decks').delete(k.id);
    for (const p in prog) if (p.startsWith(k.id + ':')) { t.objectStore('prog').delete(p); delete prog[p]; }
    decks = decks.filter(x => x !== k); render(); },
  bewaar: async () => { const notes = importNotes(), old = decks.find(d => d.name === I.name && d.id !== 'core2000');
    const d = { id: old?.id || 'd' + Date.now().toString(36), name: I.name, at: old?.at || Date.now(), notes };
    try { await saveDeck(d); } catch { I = { name: I.name, err: 'Er is te weinig opslagruimte op dit toestel.' }; return render(); }
    decks = [...decks.filter(x => x.id !== d.id), d].sort((a, b) => a.at - b.at); navigator.storage?.persist?.();
    flash = `${notes.length} woorden geïmporteerd${old ? ', je voortgang bleef behouden' : ''}.`; view = 'home'; I = null; render(); scrollTo(0, 0); },
};
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) A[b.dataset.a](b.dataset); });
// Romaji per letter: muis erover, of tikken op gsm
function tip(el) {
  document.querySelectorAll('.l.on').forEach(x => x.classList.remove('on'));
  const t = $('#tip'); t.hidden = !el; if (!el) return;
  t.textContent = el.dataset.r; el.classList.add('on');
  const b = el.getBoundingClientRect(), w = t.offsetWidth / 2 + 6;
  t.style.left = Math.max(w, Math.min(innerWidth - w, b.left + b.width / 2)) + 'px'; t.style.top = Math.max(38, b.top - 4) + 'px';
}
document.addEventListener('pointerover', e => { if (e.pointerType === 'mouse') tip(e.target.closest('.l')); });
document.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') tip(e.target.closest('.l')); });
document.addEventListener('mousedown', e => { if (S && e.target.closest('.l')) e.preventDefault(); });   // toetsenbord open houden
document.addEventListener('scroll', () => tip(null), { passive: true });
document.addEventListener('submit', e => { e.preventDefault(); S.res ? grade() : check($('#in').value); });
document.addEventListener('change', e => {
  const t = e.target, d = t.dataset;
  if (t.id === 'file' || t.id === 'restore') { const f = t.files[0]; t.value = ''; if (f) (t.id === 'file' ? importFile : restore)(f); }
  else if (d.set) { set[d.set] = t.type === 'checkbox' ? t.checked : d.set === 'nieuw' ? Math.max(0, Math.min(200, Math.round(+t.value) || 0)) : +t.value; save('set', set); }
  else if (d.type) { I.types[d.type].on = t.checked; render(); }
  else if (d.map) { I.types[d.ti].map[d.map] = +t.value; render(); }
});
(async () => {
  try { await openDb(); await load(); render(); } catch (e) { console.error(e); app.innerHTML = '<h1>Opslag niet beschikbaar</h1><p>Kotoba kan niets bewaren. Zet privé-browsen uit en herlaad de pagina.</p>'; }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(console.error);
})();
