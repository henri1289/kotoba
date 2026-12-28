const KANA = {
  basis: ['あ a い i う u え e お o','か ka き ki く ku け ke こ ko','さ sa し shi す su せ se そ so','た ta ち chi つ tsu て te と to','な na に ni ぬ nu ね ne の no','は ha ひ hi ふ fu へ he ほ ho','ま ma み mi む mu め me も mo','や ya - - ゆ yu - - よ yo','ら ra り ri る ru れ re ろ ro','わ wa - - - - - - を wo','ん n'],
  klank: ['が ga ぎ gi ぐ gu げ ge ご go','ざ za じ ji ず zu ぜ ze ぞ zo','だ da ぢ ji づ zu で de ど do','ば ba び bi ぶ bu べ be ぼ bo','ぱ pa ぴ pi ぷ pu ぺ pe ぽ po'],
  combi: ['きゃ kya きゅ kyu きょ kyo','しゃ sha しゅ shu しょ sho','ちゃ cha ちゅ chu ちょ cho','にゃ nya にゅ nyu にょ nyo','ひゃ hya ひゅ hyu ひょ hyo','みゃ mya みゅ myu みょ myo','りゃ rya りゅ ryu りょ ryo','ぎゃ gya ぎゅ gyu ぎょ gyo','じゃ ja じゅ ju じょ jo','びゃ bya びゅ byu びょ byo','ぴゃ pya ぴゅ pyu ぴょ pyo'],
};
const LIJKT = { h: [...'さきちらはほまぬめねれわるろあおいりこにたな'], k: [...'シツソンノクケタワウフヌスマムアコユヨチテラヲ'] };
const toKata = s => s.replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 96));
const toHira = s => s.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96));
const kanaRows = (g, script) => KANA[g].map(r => { const p = r.split(' '), o = [];
  for (let i = 0; i < p.length; i += 2) o.push(p[i] === '-' ? null : { k: script === 'k' ? toKata(p[i]) : p[i], r: p[i + 1] }); return o; });

const ROM = { 'ふぁ':'fa','ふぃ':'fi','ふぇ':'fe','ふぉ':'fo','てぃ':'ti','でぃ':'di','でゅ':'dyu','とぅ':'tu','どぅ':'du','うぃ':'wi','うぇ':'we','うぉ':'wo','しぇ':'she','ちぇ':'che','じぇ':'je','ゔぁ':'va','ゔぃ':'vi','ゔぇ':'ve','ゔぉ':'vo','ゔ':'vu','ぢゃ':'ja','ぢゅ':'ju','ぢょ':'jo','ぁ':'a','ぃ':'i','ぅ':'u','ぇ':'e','ぉ':'o','ゃ':'ya','ゅ':'yu','ょ':'yo' };
for (const g in KANA) for (const row of kanaRows(g, 'h')) for (const c of row) if (c) ROM[c.k] = c.r;
function romaji(kana) {
  const s = toHira(kana); let out = '', dbl = false, n = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === 'っ') { dbl = true; continue; }
    if (s[i] === 'ー') { out += out.match(/[aeiou]$/)?.[0] || ''; continue; }
    let r = ROM[s.slice(i, i + 2)]; if (r) i++; else r = ROM[s[i]] ?? (/[ぁ-ヿ一-龯]/.test(s[i]) ? '' : s[i]);
    if (dbl) { r = (r.startsWith('ch') ? 't' : /^[a-z]/.test(r) ? r[0] : '') + r; dbl = false; }
    if (n && /^[aiueoy]/.test(r)) out += "'";
    n = s[i] === 'ん'; out += r;
  }
  return out.replace(/^(kon'?nichi|konban|dewa)ha$/, '$1wa');
}
// Splitst kana in klanken: きゃ, っこ en コー blijven samen
const klanken = s => s.match(/[っッ]*[ぁ-ゔァ-ヴ][ゃゅょぁぃぅぇぉャュョァィゥェォ]?ー*|[^]/gu) || [];
const isKana = s => /^[ぁ-ヴー]+$/.test(s);
// Verdeelt de lezing over kanji en kana: 食べ物 + たべもの -> 食=た べ=べ 物=もの
function verdeel(jp, kana) {
  if (isKana(jp)) return [[jp, jp]];
  const parts = jp.match(/[ぁ-ヴー]+|[^ぁ-ヴー]+/g) || [], m = toHira(kana).match(new RegExp('^' + parts.map(p => isKana(p) ? '(' + toHira(p) + ')' : '(.+?)').join('') + '$'));
  return m ? parts.map((p, i) => [p, isKana(p) ? p : m[i + 1]]) : [[jp, kana]];
}
// Alle schrijfwijzen (Hepburn, Kunrei, macrons) naar één vorm
function normRo(s) {
  const mac = { ā:'aa',ī:'ii',ū:'uu',ē:'ee',ō:'ou',â:'aa',î:'ii',û:'uu',ê:'ee',ô:'ou' };
  return s.toLowerCase().normalize('NFC').replace(/[āīūēōâîûêô]/g, c => mac[c]).replace(/[^a-z]/g, '')
    .replace(/m(?=[bp])/g, 'n').replace(/tch/g, 'cch').replace(/shi/g, 'si').replace(/sh/g, 'sy').replace(/chi/g, 'ti').replace(/ch/g, 'ty')
    .replace(/ct/g, 'tt').replace(/tsu/g, 'tu').replace(/fu/g, 'hu').replace(/ji/g, 'zi').replace(/jy?/g, 'zy').replace(/dzu|du/g, 'zu').replace(/di/g, 'zi')
    .replace(/wo/g, 'o').replace(/nn$/, 'n');
}
const looseRo = s => normRo(s).replace(/o[uo]/g, 'o').replace(/uu/g, 'u').replace(/aa/g, 'a').replace(/ii/g, 'i').replace(/e[ei]/g, 'e');
// 'juist' | 'lang' (klinkerlengte fout) | ''
function checkRomaji(input, kana) {
  const r = romaji(kana); if (!input.trim()) return '';
  if (/(にち|ばん|で)は$/.test(kana)) input = input.trim().replace(/ha$/i, 'wa');
  if (normRo(input) === normRo(r)) return 'juist';
  return looseRo(input) && looseRo(input) === looseRo(r) ? 'lang' : '';
}
const normNl = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[ぁ-ヿ一-龯]/g, ' ').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()
  .replace(/^(to |the |an? |de |het |een |be |zich )+(?=.)/, '').replace(/(?<=.) (zijn|worden)$/, '').replace(/colour/g, 'color').replace(/grey/g, 'gray');
const meanings = s => { const all = [];
  for (const base of [s, s.replace(/[（(\[][^)）\]]*[)）\]]/g, ' ')]) { all.push(base, ...base.split(/[,;\/、；・\n]|\d+\.\s/)); }
  return [...new Set(all.map(normNl).filter(Boolean))]; };
function lev(a, b) { let p = [...Array(b.length + 1).keys()], pp;
  for (let i = 1; i <= a.length; i++) { const c = [i];
    for (let j = 1; j <= b.length; j++) { c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) c[j] = Math.min(c[j], pp[j - 2] + 1); }
    pp = p; p = c; }
  return p[b.length]; }
// 'juist' | 'typfout' | ''
function checkMeaning(input, nl) {
  const a = normNl(input), M = meanings(nl); if (!a) return '';
  if (M.includes(a)) return 'juist';
  return M.some(m => m.length >= 6 && lev(a, m) <= (m.length >= 10 ? 2 : 1)) ? 'typfout' : '';
}
const mask = (s, part) => s.split(' ').map(w => { const n = part ? Math.ceil(w.length / 2) : 1; return w.slice(0, n) + '·'.repeat(Math.max(0, w.length - n)); }).join('  ');
