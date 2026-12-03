const express = require('express'), http = require('http'), crypto = require('crypto'), { Server } = require('socket.io');
const app = express(), srv = http.createServer(app), io = new Server(srv, { maxHttpBufferSize: 1e7 });
const PW = process.env.ADMIN_PASSWORD || 'admin123', LBL = { c1: '1. çinko', c2: '2. çinko', t: 'Tombala' };
['index.html', 'admin.html', 'game.js', 'style.css'].forEach(f => app.get('/' + (f === 'index.html' ? '' : f), (_, r) => r.sendFile(f, { root: __dirname })));
app.get('/health', (_, r) => r.send('ok'));

const rnd = n => Math.floor(Math.random() * n);
let users = new Map(), cards = new Map(), rounds = new Map(), logs = {}, price = 1000, odds = { c1: 30, c2: 20, t: 10 }, auto = null, quiet = false;
const tokens = new Map();
const mkRound = (p = {}) => { const r = { id: Date.now(), status: 'waiting', drawn: [], prizes: { c1: +p.c1 || 0, c2: +p.c2 || 0, t: +p.t || 0 }, win: { c1: [], c2: [], t: [] }, order: null }; rounds.set(r.id, r); return r; };
let round = mkRound();
const stopAuto = () => { clearInterval(auto); auto = null; };
const log = (u, m) => { (logs[u] = logs[u] || []).push({ t: Date.now(), m }); };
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
      const start = c === 0 ? 1 : c * 10, pool = Array.from({ length: c === 0 ? 9 : c === 8 ? 11 : 10 }, (_, i) => start + i);
      const nums = rs.map(() => pool.splice(rnd(pool.length), 1)[0]).sort((a, b) => a - b);
      rs.forEach((r, i) => grid[r][c] = nums[i]);
    });
    return grid;
  }
}
const newCode = () => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let c; do c = 'T-' + Array.from({ length: 6 }, () => a[rnd(a.length)]).join(''); while (cards.has(c)); return c; };
const rowsDone = (c, r) => c.grid.filter(row => row.filter(Boolean).every(n => r.drawn.includes(n))).length;
const winsOf = c => { const r = rounds.get(c.round); return ['c1', 'c2', 't'].filter(k => r.win[k].includes(c.code)).map(k => ({ k, amount: r.prizes[k], paid: !!c.paid[k] })); };

const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const num = (v, d) => (v === '' || v == null || isNaN(+v) ? d : +v);
const setCfg = p => { price = num(p.price, price) || price; const c1 = Math.min(100, num(p.o1, odds.c1)), c2 = Math.min(c1, num(p.o2, odds.c2)); odds = { c1, c2, t: Math.min(c2, num(p.o3, odds.t)) }; };
const tierOf = () => { const x = Math.random() * 100; return x < odds.t ? 3 : x < odds.c2 ? 2 : x < odds.c1 ? 1 : 0; };

// Her kartın şansı satışta belirlenir (0: kazanmaz, 1: 1. çinko, 2: 2. çinko, 3: tombala).
// Çekiliş sırası ilk sayıda kartlara göre hazırlanır: kazanacak kartların satırları tamamlanır, diğerlerinin satırları bir sayıyla eksik bırakılır.
function plan() {
  const cs = [...cards.values()].filter(c => c.round === round.id), R = new Set(), B = new Set(), blk = [];
  for (const c of cs) {
    const rows = shuffle([0, 1, 2]), t = c.tier | 0;
    rows.slice(0, t).forEach(r => c.grid[r].forEach(n => n && R.add(n)));
    rows.slice(t).forEach(r => blk.push(c.grid[r].filter(Boolean)));
  }
  for (const row of blk) {
    if (row.some(n => B.has(n))) continue;
    const ok = row.filter(n => !R.has(n)); if (ok.length) B.add(ok[rnd(ok.length)]);
  }
  const pool = Array.from({ length: 90 }, (_, i) => i + 1).filter(n => !B.has(n));
  let perm, end, tries = 0;
  do { perm = shuffle(pool.slice()); end = R.size ? Math.max(...[...R].map(n => perm.indexOf(n))) + 1 : 40 + rnd(26); } while (end < 40 && tries++ < 300);
  return perm.slice(0, end);
}
function checkWins() {
  for (const c of cards.values()) {
    if (c.round !== round.id) continue;
    const n = rowsDone(c, round);
    [['c1', 1], ['c2', 2], ['t', 3]].forEach(([k, min]) => {
      if (n >= min && !round.win[k].includes(c.code)) { round.win[k].push(c.code); if (!quiet) log(c.owner, `${LBL[k]} kazandı (${c.code})`); }
    });
  }
}
function replay(list) {
  quiet = true; round.drawn = []; round.win = { c1: [], c2: [], t: [] }; round.status = list.length ? 'running' : 'waiting';
  if (!list.length) round.order = null;
  for (const n of list) { round.drawn.push(n); checkWins(); }
  quiet = false;
  if (round.order && round.drawn.length >= round.order.length) { round.status = 'finished'; stopAuto(); }
}
function draw() {
  if (round.status === 'finished') return;
  if (!round.order) round.order = plan();
  round.status = 'running'; round.drawn.push(round.order[round.drawn.length]); checkWins();
  if (round.drawn.length >= round.order.length) { round.status = 'finished'; stopAuto(); }
  io.emit('state', pub());
}
const nameOf = code => { const c = cards.get(code), u = c && users.get(c.owner); return u ? u.name : '…'; };
const pub = () => ({ id: round.id, status: round.status, drawn: round.drawn, prizes: round.prizes, auto: !!auto,
  count: [...cards.values()].filter(c => c.round === round.id).length,
  win: Object.fromEntries(Object.entries(round.win).map(([k, v]) => [k, v.map(nameOf)])) });
const adminData = () => {
  const on = new Set([...io.sockets.sockets.values()].map(x => x.user).filter(Boolean));
  return { price, odds, round: pub(), users: [...users.values()].map(u => ({ key: u.key, name: u.name, since: u.t, online: on.has(u.key), log: (logs[u.key] || []).slice(-40),
    cards: [...cards.values()].filter(c => c.owner === u.key).map(c => ({ code: c.code, t: c.t, price: c.price, cur: c.round === round.id, grid: c.grid, drawn: rounds.get(c.round).drawn, wins: winsOf(c) })) })) };
};
const NAME = /^[\p{L}\p{N} '._-]{3,30}$/u;

io.on('connection', s => {
  s.fails = 0; s.lock = 0; s.emit('state', pub());
  const sess = u => { const tk = crypto.randomBytes(16).toString('hex'); tokens.set(tk, u.key); s.user = u.key; io.emit('ppl'); return { name: u.name, token: tk }; };
  s.on('register', ({ name, pw } = {}, cb) => {
    name = String(name || '').trim(); pw = String(pw || '');
    if (!NAME.test(name)) return cb({ err: 'Karakter adı 3-30 karakter olmalı.' });
    if (pw.length < 4) return cb({ err: 'Şifre en az 4 karakter olmalı.' });
    const key = name.toLowerCase();
    if (users.has(key)) return cb({ err: 'Bu karakter adı alınmış.' });
    const salt = crypto.randomBytes(8).toString('hex'), u = { key, name, salt, hash: hash(pw, salt), t: Date.now() };
    users.set(key, u); log(key, 'Hesap oluşturdu'); cb(sess(u));
  });
  s.on('login', ({ name, pw } = {}, cb) => {
    if (Date.now() < s.lock) return cb({ err: 'Çok fazla deneme. 30 saniye bekle.' });
    const u = users.get(String(name || '').trim().toLowerCase());
    if (!u || u.hash !== hash(String(pw || ''), u.salt)) { if (++s.fails >= 5) { s.lock = Date.now() + 30000; s.fails = 0; } return cb({ err: 'Ad veya şifre hatalı.' }); }
    s.fails = 0; log(u.key, 'Giriş yaptı'); cb(sess(u));
  });
  s.on('resume', (tk, cb) => { const u = users.get(tokens.get(tk)); if (!u) return cb({ ok: false }); s.user = u.key; io.emit('ppl'); cb({ ok: true, name: u.name }); });
  s.on('logout', tk => { tokens.delete(tk); s.user = null; io.emit('ppl'); });
  s.on('disconnect', () => io.emit('ppl'));
  s.on('addcard', (code, cb) => {
    if (!s.user) return cb({ err: 'Önce giriş yap.' });
    if (Date.now() < s.lock) return cb({ err: 'Ekran kilitli. 30 saniye bekle.' });
    const c = cards.get(String(code || '').trim().toUpperCase());
    if (!c || c.owner !== s.user) { if (++s.fails >= 5) { s.lock = Date.now() + 30000; s.fails = 0; } return cb({ err: 'Kod hatalı ya da sana ait değil.' }); }
    s.fails = 0; cb({ ok: 1 });
  });
  s.on('mine', (codes, cb) => cb((Array.isArray(codes) ? codes : []).slice(0, 30).map(c => cards.get(String(c).toUpperCase())).filter(c => c && c.owner === s.user)
    .map(c => ({ code: c.code, grid: c.grid, drawn: rounds.get(c.round).drawn, wins: winsOf(c) }))));

  s.on('admin:auth', (pw, cb) => { s.admin = pw === PW; cb(s.admin); });
  const adm = (ev, fn) => s.on(ev, (d, cb) => s.admin && fn(d || {}, cb || (() => {})));
  adm('admin:data', (_, cb) => cb(adminData()));
  adm('admin:draw', () => draw());
  adm('admin:undo', () => { replay(round.drawn.slice(0, -1)); io.emit('state', pub()); });
  adm('admin:auto', ({ on, sec }) => { stopAuto(); if (on) auto = setInterval(draw, Math.max(3, +sec || 8) * 1000); io.emit('state', pub()); });
  adm('admin:new', p => { stopAuto(); setCfg(p); round = mkRound(p); io.emit('state', pub()); });
  adm('admin:prizes', (p, cb) => {
    if (round.status !== 'waiting') return cb({ err: 'Tur başladıktan sonra ayarlar değişmez.' });
    setCfg(p); round.prizes = { c1: +p.c1 || 0, c2: +p.c2 || 0, t: +p.t || 0 }; io.emit('state', pub()); cb({ ok: 1 });
  });
  adm('admin:sell', ({ user }, cb) => {
    const u = users.get(user); if (!u) return cb({ err: 'Oyuncu bulunamadı.' });
    if (round.status !== 'waiting') return cb({ err: 'Tur başladı. Kart satmak için yeni tur başlat.' });
    const code = newCode(); cards.set(code, { code, owner: u.key, round: round.id, t: Date.now(), price, tier: tierOf(), grid: makeGrid(), paid: {} });
    log(u.key, `Kart aldı ${code} ($${price})`); io.emit('state', pub()); cb({ ok: 1 });
  });
  adm('admin:pay', ({ code, k }) => { const c = cards.get(code); if (!c) return; c.paid[k] = !c.paid[k]; log(c.owner, `${LBL[k]} ödemesi ${c.paid[k] ? 'yapıldı' : 'geri alındı'} (${code})`); io.emit('state', pub()); });
  adm('admin:del', ({ code }) => { const c = cards.get(code); if (!c) return; log(c.owner, `Kart silindi (${code})`); cards.delete(code); replay(round.drawn.slice()); io.emit('state', pub()); });
  adm('admin:export', (_, cb) => cb(JSON.stringify({ users: [...users.values()], cards: [...cards.values()], rounds: [...rounds.values()], logs, price, odds, cur: round.id })));
  adm('admin:import', (txt, cb) => {
    try {
      const d = JSON.parse(txt);
      users = new Map(d.users.map(u => [u.key, u])); cards = new Map(d.cards.map(c => [c.code, c])); rounds = new Map(d.rounds.map(r => [r.id, r]));
      logs = d.logs || {}; price = d.price || 1000; odds = d.odds || odds; round = rounds.get(d.cur) || mkRound(); stopAuto(); io.emit('state', pub()); cb(true);
    } catch (e) { cb(false); }
  });
});
srv.listen(process.env.PORT || 3000, () => console.log('Tombala hazır'));
