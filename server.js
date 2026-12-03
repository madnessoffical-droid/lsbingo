const express = require('express'), http = require('http'), crypto = require('crypto'), { Server } = require('socket.io');
const app = express(), srv = http.createServer(app), io = new Server(srv, { maxHttpBufferSize: 1e7 });
const PW = process.env.ADMIN_PASSWORD || 'admin123', LBL = { c1: '1. çinko', c2: '2. çinko', t: 'Tombala' };
['index.html', 'admin.html', 'game.js', 'style.css'].forEach(f => app.get('/' + (f === 'index.html' ? '' : f), (_, r) => r.sendFile(f, { root: __dirname })));
app.get('/health', (_, r) => r.send('ok'));

const rnd = n => Math.floor(Math.random() * n);
let users = new Map(), cards = new Map(), rounds = new Map(), logs = {}, pool = 100, quiet = false, rseq = Date.now();
const tokens = new Map();
const TB = [{ id: 't1', price: 1000, max: 15 }, { id: 't5', price: 5000, max: 10 }, { id: 't10', price: 10000, max: 5 }].map(t => ({ ...t, seats: new Set(), auto: null, round: null }));
const stopAuto = t => { clearInterval(t.auto); t.auto = null; };
// Kalıcı kayıt: DATABASE_URL varsa her değişiklik Postgres'e yazılır, site açılırken oradan okunur.
const DB = process.env.DATABASE_URL, dirty = new Set(); let db = null, timer = null;
const mark = k => { dirty.add(k); if (db && !timer) timer = setTimeout(flush, 1500); };
const log = (u, m) => { (logs[u] = logs[u] || []).push({ t: Date.now(), m }); mark('logs:' + u); };
async function flush() {
  timer = null; if (!db) return;
  const keys = [...dirty]; dirty.clear();
  for (const k of keys) {
    let v = null;
    if (k === 'cfg') v = { pool };
    else if (k.startsWith('user:')) v = users.get(k.slice(5));
    else if (k.startsWith('logs:')) v = logs[k.slice(5)];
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
    else if (k.startsWith('user:')) users.set(v.key, v);
    else if (k.startsWith('logs:')) logs[k.slice(5)] = v;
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
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');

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
// Her turda masaya 24 yeni kart konur. Alınmayan kartlar "kasa kartı" olarak oyunda kalır.
function newRound(t) {
  const r = { id: ++rseq, table: t.id, status: 'waiting', drawn: [], prizes: null, win: { c1: [], c2: [], t: [] }, deck: [] };
  for (let n = 1; n <= 24; n++) { const code = newCode(); cards.set(code, { code, n, owner: null, round: r.id, t: 0, price: t.price, grid: makeGrid(), paid: {} }); r.deck.push(code); }
  rounds.set(r.id, r); mark('round:' + r.id); stopAuto(t); t.seats.clear(); t.round = r;
}

const pickedCount = r => r.deck.filter(c => cards.get(c).owner).length;
const prz = r => {
  if (r.prizes) return r.prizes;
  const pot = r.deck.map(c => cards.get(c)).filter(c => c.owner).reduce((a, c) => a + c.price, 0) * pool / 100;
  return { c1: Math.floor(pot * .2), c2: Math.floor(pot * .3), t: Math.floor(pot * .5) };
};
const rowsDone = (c, r) => c.grid.filter(row => row.filter(Boolean).every(n => r.drawn.includes(n))).length;
const winsOf = c => { const r = rounds.get(c.round); return ['c1', 'c2', 't'].filter(k => r.win[k].includes(c.code)).map(k => ({ k, amount: Math.floor(prz(r)[k] / r.win[k].length), paid: !!c.paid[k] })); };
function checkWins(r) {
  const live = r.deck.map(c => cards.get(c));
  for (const [k, min] of [['c1', 1], ['c2', 2], ['t', 3]]) {
    if (r.win[k].length) continue;
    const w = live.filter(c => rowsDone(c, r) >= min);
    if (w.length) { r.win[k] = w.map(c => c.code); if (!quiet) w.forEach(c => c.owner && log(c.owner, `${LBL[k]} kazandı (masa $${c.price}, kart ${c.n})`)); }
  }
  if (r.win.t.length) r.status = 'finished';
}
function replay(t, list) {
  const r = t.round; quiet = true; r.drawn = []; r.win = { c1: [], c2: [], t: [] }; r.status = list.length ? 'running' : 'waiting';
  if (!list.length) r.prizes = null;
  for (const n of list) { r.drawn.push(n); checkWins(r); }
  quiet = false; if (r.status === 'finished') stopAuto(t);
}
function draw(t) {
  const r = t.round; if (r.status === 'finished') return;
  if (!r.drawn.length) r.prizes = prz(r);
  const left = Array.from({ length: 90 }, (_, i) => i + 1).filter(n => !r.drawn.includes(n));
  r.status = 'running'; r.drawn.push(left[rnd(left.length)]); checkWins(r);
  if (r.status === 'finished') stopAuto(t);
  emitT(t);
}
const nm = code => { const c = cards.get(code), u = c && c.owner && users.get(c.owner); return u ? u.name : `Kasa (kart ${c ? c.n : '?'})`; };
const pubT = t => { const r = t.round; return { id: r.id, price: t.price, status: r.status, drawn: r.drawn, prizes: prz(r), auto: !!t.auto, count: pickedCount(r), seats: t.seats.size, max: t.max, win: Object.fromEntries(Object.entries(r.win).map(([k, v]) => [k, v.map(nm)])) }; };
const lobby = () => TB.map(t => ({ id: t.id, price: t.price, max: t.max, seats: t.seats.size, picked: pickedCount(t.round), status: t.round.status }));
const push = () => { io.emit('lobby', lobby()); io.emit('ppl'); };
const emitT = t => { mark('round:' + t.round.id); io.to('t:' + t.id).emit('state', pubT(t)); push(); };
const picked = (t, u) => t.round.deck.some(c => cards.get(c).owner === u);
const unseat = s => { const t = TB.find(x => x.id === s.tid); if (t && s.user && !picked(t, s.user)) t.seats.delete(s.user); };
const tbl = s => s.tid && s.rooms.has('t:' + s.tid) ? TB.find(x => x.id === s.tid) : null;
const adminData = () => {
  const on = new Set([...io.sockets.sockets.values()].map(x => x.user).filter(Boolean));
  return { pool, store: db ? 'db' : 'bellek', tables: TB.map(t => ({ ...pubT(t), tid: t.id, players: [...t.seats].map(u => { const c = t.round.deck.map(k => cards.get(k)).find(c => c.owner === u); return { name: users.get(u).name, n: c ? c.n : 0, code: c ? c.code : '', wins: c ? winsOf(c) : [] }; }) })),
    users: [...users.values()].map(u => ({ key: u.key, name: u.name, since: u.t, online: on.has(u.key), log: (logs[u.key] || []).slice(-40),
      cards: [...cards.values()].filter(c => c.owner === u.key).map(c => ({ code: c.code, n: c.n, t: c.t, price: c.price, cur: TB.some(t => t.round.id === c.round), grid: c.grid, drawn: rounds.get(c.round).drawn, wins: winsOf(c) })) })) };
};
const NAME = /^[\p{L}\p{N} '._-]{3,30}$/u;

io.on('connection', s => {
  s.fails = 0; s.lock = 0; s.emit('lobby', lobby());
  const sess = u => { const tk = crypto.randomBytes(16).toString('hex'); tokens.set(tk, u.key); s.user = u.key; push(); return { name: u.name, token: tk }; };
  s.on('register', ({ name, pw } = {}, cb) => {
    name = String(name || '').trim(); pw = String(pw || '');
    if (!NAME.test(name)) return cb({ err: 'Karakter adı 3-30 karakter olmalı.' });
    if (pw.length < 4) return cb({ err: 'Şifre en az 4 karakter olmalı.' });
    const key = name.toLowerCase();
    if (users.has(key)) return cb({ err: 'Bu karakter adı alınmış.' });
    const salt = crypto.randomBytes(8).toString('hex'), u = { key, name, salt, hash: hash(pw, salt), t: Date.now() };
    users.set(key, u); mark('user:' + key); log(key, 'Hesap oluşturdu'); cb(sess(u));
  });
  s.on('login', ({ name, pw } = {}, cb) => {
    if (Date.now() < s.lock) return cb({ err: 'Çok fazla deneme. 30 saniye bekle.' });
    const u = users.get(String(name || '').trim().toLowerCase());
    if (!u || u.hash !== hash(String(pw || ''), u.salt)) { if (++s.fails >= 5) { s.lock = Date.now() + 30000; s.fails = 0; } return cb({ err: 'Ad veya şifre hatalı.' }); }
    s.fails = 0; log(u.key, 'Giriş yaptı'); cb(sess(u));
  });
  s.on('resume', (tk, cb) => { const u = users.get(tokens.get(tk)); if (!u) return cb({ ok: false }); s.user = u.key; push(); cb({ ok: true, name: u.name }); });
  s.on('logout', tk => { tokens.delete(tk); unseat(s); s.user = undefined; push(); });
  s.on('disconnect', () => { unseat(s); push(); });
  s.on('join', ({ id, sit } = {}, cb) => {
    const t = TB.find(x => x.id === id);
    if (!s.user) return cb({ err: 'Önce giriş yap.' }); if (!t) return cb({ err: 'Masa bulunamadı.' });
    unseat(s); TB.forEach(x => s.leave('t:' + x.id));
    if (sit) {
      if (t.round.status !== 'waiting') return cb({ err: 'Tur başladı. İzleyebilirsin.' });
      if (!t.seats.has(s.user) && t.seats.size >= t.max) return cb({ err: 'Masa dolu.' });
      t.seats.add(s.user); log(s.user, `Masaya katıldı ($${t.price})`);
    }
    s.tid = id; s.join('t:' + id); s.emit('state', pubT(t)); push(); cb({ ok: 1 });
  });
  s.on('leave', () => { unseat(s); TB.forEach(x => s.leave('t:' + x.id)); s.tid = undefined; push(); });
  s.on('deck', (_, cb) => {
    const t = tbl(s); if (!t) return cb(null);
    cb(t.round.deck.map(k => { const c = cards.get(k), u = c.owner && users.get(c.owner); return { n: c.n, grid: c.grid, owner: u ? u.name : '', mine: !!s.user && c.owner === s.user }; }));
  });
  s.on('pick', (n, cb) => {
    const t = tbl(s); if (!t || !t.seats.has(s.user)) return cb({ err: 'Önce masaya katıl.' });
    if (t.round.status !== 'waiting') return cb({ err: 'Tur başladı.' });
    if (picked(t, s.user)) return cb({ err: 'Zaten bir kart aldın.' });
    const c = cards.get(t.round.deck[(+n || 0) - 1]); if (!c || c.owner) return cb({ err: 'Bu kart alınmış.' });
    c.owner = s.user; c.t = Date.now(); log(s.user, `Kart ${c.n} aldı (masa $${t.price})`); emitT(t); cb({ ok: 1 });
  });
  s.on('mine', (_, cb) => cb(!s.user ? [] : [...cards.values()].filter(c => c.owner === s.user).sort((a, b) => b.t - a.t).slice(0, 6)
    .map(c => ({ n: c.n, price: c.price, grid: c.grid, drawn: rounds.get(c.round).drawn, wins: winsOf(c) }))));

  s.on('admin:auth', (pw, cb) => { s.admin = pw === PW; cb(s.admin); });
  const adm = (ev, fn) => s.on(ev, (d, cb) => s.admin && fn(d || {}, cb || (() => {})));
  const T = id => TB.find(x => x.id === id);
  adm('admin:data', (_, cb) => cb(adminData()));
  adm('admin:draw', ({ t }) => T(t) && draw(T(t)));
  adm('admin:undo', ({ t }) => { const x = T(t); if (x) { replay(x, x.round.drawn.slice(0, -1)); emitT(x); } });
  adm('admin:auto', ({ t, on, sec }) => { const x = T(t); if (!x) return; stopAuto(x); if (on) x.auto = setInterval(() => draw(x), Math.max(3, +sec || 8) * 1000); emitT(x); });
  adm('admin:new', ({ t }) => { const x = T(t); if (x) { newRound(x); emitT(x); } });
  adm('admin:cfg', p => { const v = +p.pool; if (p.pool !== '' && v >= 0 && v <= 300) { pool = v; mark('cfg'); } TB.forEach(emitT); });
  adm('admin:pay', ({ code, k }) => { const c = cards.get(code); if (!c) return; c.paid[k] = !c.paid[k]; mark('round:' + c.round); log(c.owner, `${LBL[k]} ödemesi ${c.paid[k] ? 'yapıldı' : 'geri alındı'} (kart ${c.n})`); push(); TB.forEach(emitT); });
  adm('admin:export', (_, cb) => cb(JSON.stringify({ users: [...users.values()], cards: [...cards.values()], rounds: [...rounds.values()], logs, pool, cur: Object.fromEntries(TB.map(t => [t.id, t.round.id])) })));
  adm('admin:import', (txt, cb) => {
    try {
      const d = JSON.parse(txt);
      users = new Map(d.users.map(u => [u.key, u])); cards = new Map(d.cards.map(c => [c.code, c])); rounds = new Map(d.rounds.map(r => [r.id, r]));
      logs = d.logs || {}; pool = d.pool || 100; TB.forEach(t => { t.round = rounds.get((d.cur || {})[t.id]); if (!t.round) newRound(t); stopAuto(t); t.seats.clear(); });
      users.forEach(u => mark('user:' + u.key)); rounds.forEach(r => mark('round:' + r.id)); Object.keys(logs).forEach(k => mark('logs:' + k)); mark('cfg'); TB.forEach(emitT); cb(true);
    } catch (e) { cb(false); }
  });
});
init().then(() => srv.listen(process.env.PORT || 3000, () => console.log('Tombala hazır, kayıt:', db ? 'veritabanı' : 'bellek')));
