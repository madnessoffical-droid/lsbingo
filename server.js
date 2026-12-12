const express = require('express'), http = require('http'), { Server } = require('socket.io');
const app = express(), srv = http.createServer(app), io = new Server(srv, { maxHttpBufferSize: 1e7 });
const PW = process.env.ADMIN_PASSWORD || 'admin123', LBL = { c1: '1. çinko', c2: '2. çinko', t: 'Tombala' };
['index.html', 'admin.html', 'game.js', 'style.css'].forEach(f => app.get('/' + (f === 'index.html' ? '' : f), (_, r) => r.sendFile(f, { root: __dirname })));
app.get('/health', (_, r) => r.send('ok'));

const rnd = n => Math.floor(Math.random() * n), pk = s => String(s || '').trim().toLocaleLowerCase('tr-TR');
let cards = new Map(), rounds = new Map(), pool = 100, rseq = Date.now();
const TB = [{ id: 't250', price: 250, max: 15 }, { id: 't500', price: 500, max: 10 }, { id: 't1000', price: 1000, max: 5 }].map(t => ({ ...t, auto: null, round: null }));
const stopAuto = t => { clearInterval(t.auto); t.auto = null; };

// Kalıcı kayıt: DATABASE_URL varsa turlar ve kartlar Postgres'e yazılır, site açılırken oradan okunur.
const DB = process.env.DATABASE_URL, dirty = new Set(); let db = null, timer = null;
const mark = k => { dirty.add(k); if (db && !timer) timer = setTimeout(flush, 1500); };
async function flush() {
  timer = null; if (!db) return;
  const keys = [...dirty]; dirty.clear();
  for (const k of keys) {
    let v = null;
    if (k === 'cfg') v = { pool };
    else if (k.startsWith('round:')) { const r = rounds.get(+k.slice(6)); if (r) v = { r, cards: r.deck.map(c => cards.get(c)) }; }
    if (v == null) continue;
    try { await db.query('insert into kv (k, v) values ($1, $2::jsonb) on conflict (k) do update set v = excluded.v', [k, JSON.stringify(v)]); }
    catch (e) { console.error('Kayıt hatası:', e.message); dirty.add(k); }
  }
  if (dirty.size && !timer) timer = setTimeout(flush, 5000);
}
function load(rows) {
  for (const { k, v } of rows) {
    if (k === 'cfg') pool = v.pool;
    else if (k.startsWith('round:')) { rounds.set(v.r.id, v.r); v.cards.forEach(c => cards.set(c.code, c)); }
  }
  const last = {}; rounds.forEach(r => { if (!last[r.table] || r.id > last[r.table].id) last[r.table] = r; });
  rseq = Math.max(rseq, ...rounds.keys());
  TB.forEach(t => { if (last[t.id]) t.round = last[t.id]; else newRound(t); });
}
async function init() {
  let rows = [];
  if (DB) try {
    const { Pool } = require('pg'), u = new URL(DB); u.searchParams.delete('channel_binding');
    db = new Pool({ connectionString: u.toString(), ssl: { rejectUnauthorized: false }, max: 3, idleTimeoutMillis: 10000 });
    db.on('error', e => console.error('Veritabanı bağlantısı:', e.message));
    await db.query('create table if not exists kv (k text primary key, v jsonb not null)');
    rows = (await db.query('select k, v from kv')).rows;
  } catch (e) { console.error('Veritabanına bağlanılamadı, bellekte çalışıyor:', e.message); db = null; }
  load(rows);
}
process.on('SIGTERM', async () => { await flush(); process.exit(0); });

function makeGrid() {
  for (;;) {
    const cnt = Array(9).fill(1);
    for (let e = 6; e;) { const c = rnd(9); if (cnt[c] < 3) { cnt[c]++; e--; } }
    const rowsOf = cnt.map(n => [0, 1, 2].sort(() => Math.random() - .5).slice(0, n).sort());
    const sums = [0, 0, 0];
    rowsOf.forEach(rs => rs.forEach(r => sums[r]++));
    if (!sums.every(s => s === 5)) continue;
    const grid = [0, 1, 2].map(() => Array(9).fill(0));
    rowsOf.forEach((rs, c) => {
      const start = c === 0 ? 1 : c * 10, pl = Array.from({ length: c === 0 ? 9 : c === 8 ? 11 : 10 }, (_, i) => start + i);
      const nums = rs.map(() => pl.splice(rnd(pl.length), 1)[0]).sort((a, b) => a - b);
      rs.forEach((r, i) => grid[r][c] = nums[i]);
    });
    return grid;
  }
}
const newCode = () => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let c; do c = 'T-' + Array.from({ length: 6 }, () => a[rnd(a.length)]).join(''); while (cards.has(c)); return c; };
// Her turda masaya 24 yeni kart konur. Yönetici kartları oyuncu adına alır, alınmayanlar kasa kartı olarak oyunda kalır.
function newRound(t) {
  const r = { id: ++rseq, table: t.id, status: 'waiting', drawn: [], prizes: null, win: { c1: [], c2: [], t: [] }, deck: [] };
  for (let n = 1; n <= 24; n++) { const code = newCode(); cards.set(code, { code, n, owner: null, round: r.id, t: 0, price: t.price, grid: makeGrid(), paid: {} }); r.deck.push(code); }
  rounds.set(r.id, r); mark('round:' + r.id); stopAuto(t); t.round = r;
}
const cardsOf = r => r.deck.map(k => cards.get(k)), owners = r => new Set(cardsOf(r).filter(c => c.owner).map(c => pk(c.owner)));
const pickedCount = r => cardsOf(r).filter(c => c.owner).length;
const prz = r => {
  if (r.prizes) return r.prizes;
  const pot = cardsOf(r).filter(c => c.owner).reduce((a, c) => a + c.price, 0) * pool / 100;
  return { c1: Math.floor(pot * .2), c2: Math.floor(pot * .3), t: Math.floor(pot * .5) };
};
const rowsDone = (c, r) => c.grid.filter(row => row.filter(Boolean).every(n => r.drawn.includes(n))).length;
const winsOf = c => { const r = rounds.get(c.round); return ['c1', 'c2', 't'].filter(k => r.win[k].includes(c.code)).map(k => ({ k, amount: Math.floor(prz(r)[k] / r.win[k].length), paid: !!c.paid[k] })); };
function assignCard(t, name, n) {
  const r = t.round; name = String(name || '').trim().slice(0, 40);
  if (r.status !== 'waiting') return { err: 'Tur başladı. Kart atanamaz.' };
  if (name.length < 2) return { err: 'Karakter adını yaz.' };
  const c = cards.get(r.deck[(+n || 0) - 1]); if (!c) return { err: 'Kart bulunamadı.' };
  if (c.owner) return { err: 'Bu kart zaten alınmış.' };
  const mine = cardsOf(r).filter(k => k.owner && pk(k.owner) === pk(name));
  if (mine.length >= 2) return { err: `${mine[0].owner} zaten 2 kart aldı.` };
  if (!mine.length && owners(r).size >= t.max) return { err: 'Masa dolu.' };
  c.owner = mine.length ? mine[0].owner : name; c.t = Date.now(); return { ok: 1 };
}
function releaseCard(t, n) {
  const r = t.round; if (r.status !== 'waiting') return { err: 'Tur başladıktan sonra kart geri alınamaz.' };
  const c = cards.get(r.deck[(+n || 0) - 1]); if (c) { c.owner = null; c.t = 0; } return { ok: 1 };
}
// Bir kart yalnızca bir ödül alır: çinko alan kart sonraki ödülleri alamaz.
function checkWins(r) {
  const live = cardsOf(r), done = new Set([...r.win.c1, ...r.win.c2, ...r.win.t]);
  for (const [k, min] of [['c1', 1], ['c2', 2], ['t', 3]]) {
    if (r.win[k].length) continue;
    const w = live.filter(c => !done.has(c.code) && rowsDone(c, r) >= min);
    if (w.length) { r.win[k] = w.map(c => c.code); w.forEach(c => done.add(c.code)); }
  }
  if (r.win.t.length) r.status = 'finished';
}
function replay(t, list) {
  const r = t.round; r.drawn = []; r.win = { c1: [], c2: [], t: [] }; r.status = list.length ? 'running' : 'waiting';
  if (!list.length) r.prizes = null;
  for (const n of list) { r.drawn.push(n); checkWins(r); }
  if (r.status === 'finished') stopAuto(t);
}
function draw(t) {
  const r = t.round; if (r.status === 'finished') return;
  if (!r.drawn.length) r.prizes = prz(r);
  const left = Array.from({ length: 90 }, (_, i) => i + 1).filter(n => !r.drawn.includes(n));
  r.status = 'running'; r.drawn.push(left[rnd(left.length)]); checkWins(r);
  if (r.status === 'finished') stopAuto(t);
  emitT(t);
}
const nm = code => { const c = cards.get(code); return c ? `Kart ${c.n} (${c.owner || 'kasa'})` : '?'; };
const pubT = t => {
  const r = t.round;
  return { id: r.id, table: t.id, price: t.price, max: t.max, status: r.status, drawn: r.drawn, prizes: prz(r), auto: !!t.auto, count: pickedCount(r), players: owners(r).size,
    cards: cardsOf(r).map(c => ({ n: c.n, grid: c.grid, owner: c.owner || '', w: ['c1', 'c2', 't'].filter(k => r.win[k].includes(c.code)) })),
    win: Object.fromEntries(Object.entries(r.win).map(([k, v]) => [k, v.map(nm)])) };
};
const lobby = () => TB.map(t => ({ id: t.id, price: t.price, max: t.max, status: t.round.status, picked: pickedCount(t.round), players: owners(t.round).size }));
const push = () => io.emit('lobby', lobby());
const emitT = t => { mark('round:' + t.round.id); io.to('t:' + t.id).emit('state', pubT(t)); push(); };
const adminData = () => {
  const P = {};
  for (const c of cards.values()) {
    if (!c.owner) continue;
    const k = pk(c.owner), p = P[k] = P[k] || { name: c.owner, in: 0, out: 0, pend: 0, cards: [] }, wins = winsOf(c);
    p.in += c.price; wins.forEach(w => w.paid ? p.out += w.amount : p.pend += w.amount);
    p.cards.push({ code: c.code, n: c.n, t: c.t, price: c.price, cur: TB.some(t => t.round.id === c.round), grid: c.grid, drawn: rounds.get(c.round).drawn, wins });
  }
  const players = Object.values(P).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  players.forEach(p => p.cards.sort((a, b) => b.t - a.t));
  return { pool, store: db ? 'db' : 'bellek', players, tables: TB.map(t => {
    const H = {}; cardsOf(t.round).filter(c => c.owner).forEach(c => { (H[pk(c.owner)] = H[pk(c.owner)] || { name: c.owner, cards: [] }).cards.push({ n: c.n, code: c.code, wins: winsOf(c) }); });
    return { ...pubT(t), tid: t.id, holders: Object.values(H) };
  }) };
};

io.on('connection', s => {
  s.emit('lobby', lobby());
  s.on('watch', ({ id } = {}) => { TB.forEach(x => s.leave('t:' + x.id)); const t = TB.find(x => x.id === id); if (t) { s.join('t:' + id); s.emit('state', pubT(t)); } });
  s.on('admin:auth', (pw, cb) => { s.admin = pw === PW; cb(s.admin); });
  const adm = (ev, fn) => s.on(ev, (d, cb) => s.admin && fn(d || {}, cb || (() => {})));
  const T = id => TB.find(x => x.id === id);
  adm('admin:data', (_, cb) => cb(adminData()));
  adm('admin:draw', ({ t }) => T(t) && draw(T(t)));
  adm('admin:undo', ({ t }) => { const x = T(t); if (x) { replay(x, x.round.drawn.slice(0, -1)); emitT(x); } });
  adm('admin:auto', ({ t, on, sec }) => { const x = T(t); if (!x) return; stopAuto(x); if (on) x.auto = setInterval(() => draw(x), Math.max(3, +sec || 8) * 1000); emitT(x); });
  adm('admin:new', ({ t }) => { const x = T(t); if (x) { newRound(x); emitT(x); } });
  adm('admin:assign', ({ t, name, n }, cb) => { const x = T(t); if (!x) return cb({ err: 'Masa yok.' }); const r = assignCard(x, name, n); if (r.ok) emitT(x); cb(r); });
  adm('admin:release', ({ t, n }, cb) => { const x = T(t); if (!x) return cb({ err: 'Masa yok.' }); const r = releaseCard(x, n); if (r.ok) emitT(x); cb(r); });
  adm('admin:pay', ({ code, k }) => { const c = cards.get(code); if (!c) return; c.paid[k] = !c.paid[k]; mark('round:' + c.round); push(); });
  adm('admin:cfg', p => { const v = +p.pool; if (p.pool !== '' && v >= 0 && v <= 300) { pool = v; mark('cfg'); } TB.forEach(emitT); });
  adm('admin:export', (_, cb) => cb(JSON.stringify({ cards: [...cards.values()], rounds: [...rounds.values()], pool, cur: Object.fromEntries(TB.map(t => [t.id, t.round.id])) })));
  adm('admin:import', (txt, cb) => {
    try {
      const d = JSON.parse(txt);
      cards = new Map(d.cards.map(c => [c.code, c])); rounds = new Map(d.rounds.map(r => [r.id, r])); pool = d.pool || 100;
      TB.forEach(t => { t.round = rounds.get((d.cur || {})[t.id]); if (!t.round) newRound(t); stopAuto(t); });
      rounds.forEach(r => mark('round:' + r.id)); mark('cfg'); TB.forEach(emitT); cb(true);
    } catch (e) { cb(false); }
  });
});
init().then(() => srv.listen(process.env.PORT || 3000, () => console.log('Tombala hazır, kayıt:', db ? 'veritabanı' : 'bellek')));
