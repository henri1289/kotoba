// Leest .apkg/.colpkg rechtstreeks in de browser: zip -> (zstd) -> SQLite.
// Alleen de databank wordt uitgepakt, geen media, zodat grote decks ook op gsm lukken.
const FZSTD = 'https://cdn.jsdelivr.net/npm/fzstd@0.1.1/esm/index.mjs';

async function zipEntries(blob) {
  const tailLen = Math.min(blob.size, 65557), off = blob.size - tailLen;
  const t = new DataView(await blob.slice(off).arrayBuffer());
  let p = tailLen - 22;
  while (p >= 0 && t.getUint32(p, true) !== 0x06054b50) p--;
  if (p < 0) throw Error('Dit is geen geldig Anki-bestand (.apkg).');
  const size = t.getUint32(p + 12, true), start = t.getUint32(p + 16, true);
  if (start === 0xffffffff) throw Error('Dit bestand is te groot. Exporteer het deck zonder media.');
  const buf = await blob.slice(start, start + size).arrayBuffer(), d = new DataView(buf), out = {};
  for (let i = 0; i + 46 <= size && d.getUint32(i, true) === 0x02014b50;) {
    const n = d.getUint16(i + 28, true), x = d.getUint16(i + 30, true), c = d.getUint16(i + 32, true);
    out[new TextDecoder().decode(new Uint8Array(buf, i + 46, n))] =
      { method: d.getUint16(i + 10, true), size: d.getUint32(i + 20, true), at: d.getUint32(i + 42, true) };
    i += 46 + n + x + c;
  }
  return out;
}
async function unzip(blob, e) {
  const h = new DataView(await blob.slice(e.at, e.at + 30).arrayBuffer());
  const s = e.at + 30 + h.getUint16(26, true) + h.getUint16(28, true);
  const raw = blob.slice(s, s + e.size);
  if (e.method === 0) return new Uint8Array(await raw.arrayBuffer());
  if (e.method !== 8) throw Error('Onbekende compressie in dit bestand.');
  return new Uint8Array(await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
}

class SQLite {
  constructor(u8) {
    this.u = u8; this.d = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (new TextDecoder().decode(u8.subarray(0, 15)) !== 'SQLite format 3') throw Error('De databank in dit deck is onleesbaar.');
    this.ps = this.d.getUint16(16); if (this.ps === 1) this.ps = 65536;
    this.us = this.ps - u8[20];
    this.td = new TextDecoder();
    this.tables = {};
    for (const r of this.walk(1)) if (r[0] === 'table') this.tables[r[1]] = r[3];
  }
  varint(p) {
    let v = 0;
    for (let i = 0; i < 8; i++) { const b = this.b[p++]; v = v * 128 + (b & 127); if (b < 128) return [v, p]; }
    return [v * 256 + this.b[p++], p];
  }
  rows(name) { return this.tables[name] ? [...this.walk(this.tables[name])] : null; }
  *walk(page) {
    const base = (page - 1) * this.ps, h = base + (page === 1 ? 100 : 0), type = this.u[h];
    const inner = type === 2 || type === 5, table = type === 5 || type === 13;
    if (![2, 5, 10, 13].includes(type)) throw Error('De databank in dit deck is beschadigd.');
    const n = this.d.getUint16(h + 3);
    for (let i = 0; i < n; i++) {
      let p = base + this.d.getUint16(h + (inner ? 12 : 8) + i * 2), len, id = null;
      if (inner) { yield* this.walk(this.d.getUint32(p)); p += 4; if (table) continue; }
      this.b = this.u;
      [len, p] = this.varint(p);
      if (table) [id, p] = this.varint(p);
      yield this.record(this.payload(p, len, table), id);
    }
    if (inner) yield* this.walk(this.d.getUint32(h + 8));
  }
  payload(p, len, table) {
    const U = this.us, X = table ? U - 35 : Math.floor((U - 12) * 64 / 255) - 23;
    if (len <= X) return this.u.subarray(p, p + len);
    const M = Math.floor((U - 12) * 32 / 255) - 23, K = M + (len - M) % (U - 4), loc = K <= X ? K : M;
    const out = new Uint8Array(len); out.set(this.u.subarray(p, p + loc));
    let at = loc, next = this.d.getUint32(p + loc);
    while (next && at < len) {
      const b = (next - 1) * this.ps, k = Math.min(U - 4, len - at);
      out.set(this.u.subarray(b + 4, b + 4 + k), at); at += k; next = this.d.getUint32(b);
    }
    return out;
  }
  record(b, id) {
    this.b = b;
    const d = new DataView(b.buffer, b.byteOffset, b.byteLength), out = [];
    let [hl, p] = this.varint(0), q = hl;
    while (p < hl) {
      let t; [t, p] = this.varint(p);
      if (t === 0) out.push(out.length === 0 ? id : null);
      else if (t < 7) {
        const n = [0, 1, 2, 3, 4, 6, 8][t];
        if (t === 6) out.push(Number(d.getBigInt64(q)));
        else { let v = d.getInt8(q); for (let i = 1; i < n; i++) v = v * 256 + b[q + i]; out.push(v); }
        q += n;
      } else if (t === 7) { out.push(d.getFloat64(q)); q += 8; }
      else if (t < 12) out.push(t - 8);
      else { const n = (t - (t % 2 ? 13 : 12)) / 2, s = b.subarray(q, q + n); out.push(t % 2 ? this.td.decode(s) : s); q += n; }
    }
    return out;
  }
}

// Resultaat: [{name, fields:[naam], notes:[{id, f:[tekst]}]}] per notitietype
async function readApkg(blob) {
  const z = await zipEntries(blob);
  let bytes;
  if (z['collection.anki21b']) {
    let lib;
    try { lib = await import(FZSTD); }
    catch { throw Error('Voor dit nieuwe Anki-formaat is de eerste keer internet nodig. Of exporteer met "Ondersteun oudere Anki-versies" aangevinkt.'); }
    bytes = lib.decompress(await unzip(blob, z['collection.anki21b']));
  } else {
    const e = z['collection.anki21'] || z['collection.anki2'];
    if (!e) throw Error('Geen Anki-databank gevonden in dit bestand.');
    bytes = await unzip(blob, e);
  }
  const db = new SQLite(bytes), types = {};
  if (db.tables.notetypes) {
    for (const r of db.rows('notetypes')) types[r[0]] = { name: r[1], fields: [], notes: [] };
    for (const r of db.rows('fields')) if (types[r[0]]) types[r[0]].fields[r[1]] = r[2];
  } else {
    const models = JSON.parse(db.rows('col')[0][9]);
    for (const id in models) types[id] = { name: models[id].name, notes: [],
      fields: models[id].flds.slice().sort((a, b) => a.ord - b.ord).map(f => f.name) };
  }
  const due = {};   // volgorde van nieuwe kaarten zoals in Anki
  for (const c of db.rows('cards') || []) if (c[6] === 0) due[c[1]] = Math.min(due[c[1]] ?? Infinity, c[8]);
  for (const n of db.rows('notes')) types[n[2]]?.notes.push({ id: String(n[0]), f: String(n[6]).split('\x1f'), due: due[n[0]] ?? -1 });
  const res = Object.values(types).filter(t => t.notes.length);
  res.forEach(t => t.notes.sort((a, b) => a.due - b.due));
  return res.sort((a, b) => b.notes.length - a.notes.length);
}

function readText(txt) {
  const sepName = txt.match(/^#separator:(.+)$/mi)?.[1].trim().toLowerCase();
  const body = txt.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l && !/^#\w+( \w+)?:/.test(l)).join('\n');
  const first = body.split('\n')[0] || '';
  const sep = { tab: '\t', comma: ',', semicolon: ';', pipe: '|' }[sepName] || ['\t', ';', '|', ','].find(s => first.includes(s));
  if (!sep) throw Error('Geen kolommen gevonden. Zet per regel: Japans, kana, betekenis, gescheiden door een tab of puntkomma.');
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i <= body.length; i++) {
    const c = body[i];
    if (q && c !== undefined) { if (c === '"') { if (body[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"' && !cur) q = true;
    else if (c === sep) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === undefined) { row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  const n = Math.max(...rows.map(r => r.length));
  return [{ name: 'Tekstbestand', fields: Array.from({ length: n }, (_, i) => 'Kolom ' + (i + 1)),
    notes: rows.filter(r => r.length > 1).map(r => ({ id: hash(r[0] + '|' + r[1]), f: Array.from({ length: n }, (_, i) => r[i] || '') })) }];
}
function hash(s) { let h = 5381, g = 52711; for (const c of s) { const x = c.codePointAt(0); h = (h * 33 ^ x) >>> 0; g = (g * 31 + x) >>> 0; } return h.toString(36) + g.toString(36); }

const plain = s => String(s || '').replace(/\[sound:[^\]]*\]|\[anki:[^\]]*\]/g, '')
  .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
  .replace(/<rt[^>]*>([\s\S]*?)<\/rt>/gi, '[$1]').replace(/<rp[^>]*>[\s\S]*?<\/rp>/gi, '')
  .replace(/<(br|\/div|\/p|\/li)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&')
  .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();

// Raadt welke velden kanji, kana, betekenis en zin zijn
function guessFields(t) {
  const N = t.fields.length, S = t.notes.slice(0, 80), info = [];
  for (let i = 0; i < N; i++) {
    const v = S.map(n => plain(n.f[i])).filter(Boolean), k = f => v.length ? v.filter(f).length / v.length : 0;
    info.push({ i, name: t.fields[i].toLowerCase(), fill: v.length / S.length, len: v.reduce((a, x) => a + x.length, 0) / (v.length || 1),
      jp: k(x => /[ぁ-ヿ一-龯]/.test(x) && !/[a-z]{3}/i.test(x)), kana: k(x => /^[ぁ-ヿー・\s~〜、。]+$/.test(x)),
      lat: k(x => /[a-z]{2}/i.test(x) && !/[ぁ-ヿ一-龯]/.test(x)), br: k(x => /\[[ぁ-ヿ]+\]/.test(x)) });
  }
  const sent = f => /sentence|example|zin\b|zinnen|context|cloze/.test(f.name);
  const junk = f => /audio|sound|image|picture|index|\bid\b|frequency|\bpos\b|tag|note|caution|pitch|sort|key|cloze/.test(f.name);
  const best = (score, used) => info.filter(f => !junk(f) && f.fill > .2 && !used.includes(f.i))
    .map(f => [score(f), f.i]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0])[0]?.[1] ?? -1;
  const word = f => /vocab|word|woord/.test(f.name) ? 4 : 0;
  const u = [], add = i => (i >= 0 && u.push(i), i);
  const jp = add(best(f => f.jp < .6 || sent(f) ? 0 : 5 + word(f) + (/kanji|expression|front|japan/.test(f.name) ? 2 : 0) - f.kana * 3 - (/reading|kana|furigana/.test(f.name) ? 3 : 0) - f.len / 8 - f.br, u));
  const kana = add(best(f => sent(f) || f.jp < .6 || (f.kana < .7 && f.br < .3) ? 0 : 3 + word(f) + f.kana * 3 + (/reading|kana|yomi|hiragana/.test(f.name) ? 3 : 0) - f.len / 8, u));
  const nl = add(best(f => f.lat < .5 || sent(f) || /roma?ji/.test(f.name) ? 0 : 3 + word(f) + (/mean|english|dutch|nederlands|betekenis|transl|vertaling|back|definition/.test(f.name) ? 4 : 0), u));
  const zin = add(best(f => f.jp > .6 && f.len > 6 && (sent(f) || /expression/.test(f.name)) ? 5 + f.br * 3 - f.kana * 2 : 0, u));
  const zinNl = zin < 0 ? -1 : add(best(f => f.lat > .5 && sent(f) ? 5 + (/mean|english|transl|vertaling/.test(f.name) ? 3 : 0) : 0, u));
  return { jp, kana, nl, zin, zinNl };
}
const stripFuri = s => s.replace(/ ?([^\s\[\]ぁ-ヿ]+)\[([^\]]*)\]/g, '$1').replace(/ /g, '');
const readFuri = s => s.replace(/ ?([^\s\[\]ぁ-ヿ]+)\[([^\]]*)\]/g, '$2').replace(/ /g, '');
function toNote(n, m) {
  const g = i => i >= 0 ? plain(n.f[i]) : '';
  let jp = g(m.jp).split('\n')[0], kana = g(m.kana).split('\n')[0], x;
  if (!kana && (x = jp.match(/^(.+?)\s*[（(【]([ぁ-ヿー]+)[)）】]$/))) { jp = x[1]; kana = x[2]; }
  if (/\[/.test(kana)) kana = readFuri(kana);
  if (/\[/.test(jp)) { kana = kana || readFuri(jp); jp = stripFuri(jp); }
  if (!jp) jp = kana;
  if (!kana && /^[ぁ-ヿー・\s]+$/.test(jp)) kana = jp;
  return { id: n.id, jp, kana, nl: g(m.nl).replace(/\n/g, '; '), zin: g(m.zin).replace(/\n/g, ' '), zinNl: g(m.zinNl).replace(/\n/g, ' ') };
}
