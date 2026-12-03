const express = require('express'), http = require('http'), crypto = require('crypto'), { Server } = require('socket.io');
const app = express(), srv = http.createServer(app), io = new Server(srv, { maxHttpBufferSize: 1e7 });
const PW = process.env.ADMIN_PASSWORD || 'admin123', LBL = { c1: '1. çinko', c2: '2. çinko', t: 'Tombala' };
['index.html', 'admin.html', 'game.js', 'style.css'].forEach(f => app.get('/' + (f === 'index.html' ? '' : f), (_, r) => r.sendFile(f, { root: __dirname })));
app.get('/health', (_, r) => r.send('ok'));

const rnd = n => Math.floor(Math.random() * n);
let users = new Map(), cards = new Map(), rounds = new Map(), logs = {}, price = 1000, auto = null, quiet = false;
const tokens = new Map();
const mkRound = (p = {}) => { const r = { id: Date.now(), status: 'waiting', drawn: [], prizes: { c1: +p.c1 || 0, c2: +p.c2 || 0, t: +p.t || 0 }, win: { c1: [], c2: [], t: [] } }; rounds.set(r.id, r); return r; };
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
const winsOf = c => { const r = rounds.get(c.round); return ['c1', 'c2', 't'].filter(k => r.win[k].includes(c.code)).map(k => ({ k, amount: Math.floor(r.prizes[k] / r.win[k].length), paid: !!c.paid[k] })); };

function checkWins() {
  const live = [...cards.values()].filter(c => c.round === round.id);
  for (const [k, min] of [['c1', 1], ['c2', 2], ['t', 3]]) {
    if (round.win[k].length) continue;
    const w = live.filter(c => rowsDone(c, round) >= min);
    if (w.length) { round.win[k] = w.map(c => c.code); if (!quiet) w.forEach(c => log(c.owner, `${LBL[k]} kazandı (${c.code})`)); }
  }
  if (round.win.t.length) { round.status = 'finished'; stopAuto(); }
}
function replay(list) {
  quiet = true; round.drawn = []; round.win = { c1: [], c2: [], t: [] }; round.status = list.length ? 'running' : 'waiting';
  for (const n of list) { round.drawn.push(n); checkWins(); }
  quiet = false;
}
function draw() {
  if (round.status === 'finished') return;
  const left = Array.from({ length: 90 }, (_, i) => i + 1).filter(n => !round.drawn.includes(n));
  if (!left.length) return stopAuto();
  round.status = 'running'; round.drawn.push(left[rnd(left.length)]);
  checkWins(); io.emit('state', pub());
}
const nameOf = code => { const c = cards.get(code), u = c && users.get(c.owner); return u ? u.name : '…'; };
const pub = () => ({ id: round.id, status: round.status, drawn: round.drawn, prizes: round.prizes, auto: !!auto,
  count: [...cards.values()].filter(c => c.round === round.id).length,
  win: Object.fromEntries(Object.entries(round.win).map(([k, v]) => [k, v.map(nameOf)])) });
const adminData = () => {
  const on = new Set([...io.sockets.sockets.values()].map(x => x.user).filter(Boolean));
  return { price, round: pub(), users: [...users.values()].map(u => ({ key: u.key, name: u.name, since: u.t, online: on.has(u.key), log: (logs[u.key] || []).slice(-40),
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
  adm('admin:new', p => { stopAuto(); price = +p.price || price; round = mkRound(p); io.emit('state', pub()); });
  adm('admin:sell', ({ user }) => {
    const u = users.get(user); if (!u) return;
    const code = newCode(); cards.set(code, { code, owner: u.key, round: round.id, t: Date.now(), price, grid: makeGrid(), paid: {} });
    log(u.key, `Kart aldı ${code} ($${price})`); io.emit('state', pub());
  });
  adm('admin:pay', ({ code, k }) => { const c = cards.get(code); if (!c) return; c.paid[k] = !c.paid[k]; log(c.owner, `${LBL[k]} ödemesi ${c.paid[k] ? 'yapıldı' : 'geri alındı'} (${code})`); io.emit('state', pub()); });
  adm('admin:del', ({ code }) => { const c = cards.get(code); if (!c) return; log(c.owner, `Kart silindi (${code})`); cards.delete(code); replay(round.drawn.slice()); io.emit('state', pub()); });
  adm('admin:export', (_, cb) => cb(JSON.stringify({ users: [...users.values()], cards: [...cards.values()], rounds: [...rounds.values()], logs, price, cur: round.id })));
  adm('admin:import', (txt, cb) => {
    try {
      const d = JSON.parse(txt);
      users = new Map(d.users.map(u => [u.key, u])); cards = new Map(d.cards.map(c => [c.code, c])); rounds = new Map(d.rounds.map(r => [r.id, r]));
      logs = d.logs || {}; price = d.price || 1000; round = rounds.get(d.cur) || mkRound(); stopAuto(); io.emit('state', pub()); cb(true);
    } catch (e) { cb(false); }
  });
});
srv.listen(process.env.PORT || 3000, () => console.log('Tombala hazır'));
