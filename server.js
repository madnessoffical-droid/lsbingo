const express = require('express'), http = require('http'), crypto = require('crypto'), { Server } = require('socket.io');
const app = express(), srv = http.createServer(app), io = new Server(srv, { maxHttpBufferSize: 1e7 });
const PW = process.env.ADMIN_PASSWORD || 'admin123', LBL = { c1: '1. çinko', c2: '2. çinko', t: 'Tombala' };
['index.html', 'admin.html', 'game.js', 'style.css'].forEach(f => app.get('/' + (f === 'index.html' ? '' : f), (_, r) => r.sendFile(f, { root: __dirname })));
app.get('/health', (_, r) => r.send('ok'));

const rnd = n => Math.floor(Math.random() * n);
let users = new Map(), cards = new Map(), rounds = new Map(), reqs = new Map(), logs = {}, pool = 100, quiet = false, rseq = Date.now();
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
    else if (k.startsWith('req:')) v = reqs.get(+k.slice(4));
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
    else if (k.startsWith('user:')) users.set(v.key, { balance: 0, tx: [], ...v });
    else if (k.startsWith('logs:')) logs[k.slice(5)] = v;
    else if (k.startsWith('req:')) reqs.set(v.id, v);
    else if (k.startsWith('round:')) { rounds.set(v.r.id, v.r); v.cards.forEach(c => cards.set(c.code, c)); }
  }
  const last = {}; rounds.forEach(r => { if (!last[r.table] || r.id > last[r.table].id) last[r.table] = r; });
  rseq = Math.max(rseq, ...rounds.keys(), ...reqs.keys());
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
// Bakiye: oyuncu hesabı. Kart alımı bakiyeden düşer, ödüller tur bitince bakiyeye işlenir.
const meOf = k => { const u = users.get(k); return { balance: u.balance || 0, reqs: [...reqs.values()].filter(q => q.user === k).sort((a, b) => b.t - a.t).slice(0, 10), tx: (u.tx || []).slice(-15).reverse() }; };
const notify = k => { for (const x of io.sockets.sockets.values()) if (x.user === k) x.emit('me', meOf(k)); };
function credit(k, amt, type, note) {
  const u = users.get(k); u.balance = (u.balance || 0) + amt; (u.tx = u.tx || []).push({ t: Date.now(), type, amt, bal: u.balance, note });
  mark('user:' + k); notify(k);
}
function settle(r) {
  const fin = r.status === 'finished';
  for (const code of r.deck) {
    const c = cards.get(code); if (!c.owner) continue;
    for (const k of ['c1', 'c2', 't']) {
      const should = fin && r.win[k].includes(code);
      if (should && !c.paid[k]) { const a = Math.floor(prz(r)[k] / r.win[k].length); credit(c.owner, a, 'prize', `${LBL[k]} ödülü (kart ${c.n})`); c.paid[k] = a; }
      else if (!should && c.paid[k]) { if (typeof c.paid[k] === 'number') credit(c.owner, -c.paid[k], 'prize', `${LBL[k]} ödülü geri alındı`); c.paid[k] = 0; }
    }
  }
  mark('round:' + r.id);
}
function addReq(k, type, amt) {
  amt = Math.floor(+amt); const u = users.get(k);
  if (!(amt >= 1 && amt <= 1e8)) return { err: 'Geçerli bir tutar yaz.' };
  if ([...reqs.values()].filter(q => q.user === k && q.status === 'pending' && q.type === type).length >= 3) return { err: 'Bekleyen 3 talebin var. Yetkilinin onaylamasını bekle.' };
  if (type === 'wd') { if (amt > (u.balance || 0)) return { err: 'Bakiyenden fazla çekemezsin.' }; credit(k, -amt, 'wd', 'Para çekme talebi'); }
  const q = { id: ++rseq, user: k, type, amount: amt, final: 0, status: 'pending', t: Date.now() };
  reqs.set(q.id, q); mark('req:' + q.id); log(k, `${type === 'dep' ? 'Bakiye yükleme' : 'Para çekme'} talebi ($${amt})`); push(); return { ok: 1 };
}
function procReq(id, ok, amount) {
  const q = reqs.get(id); if (!q || q.status !== 'pending') return { err: 'Talep bulunamadı ya da işlenmiş.' };
  if (q.type === 'dep') { const a = ok ? Math.floor(+amount) : 0; if (ok && !(a > 0)) return { err: 'Geçersiz tutar.' }; q.final = a; if (ok) credit(q.user, a, 'dep', 'Bakiye yükleme onaylandı'); }
  else { q.final = ok ? q.amount : 0; if (!ok) credit(q.user, q.amount, 'refund', 'Çekim talebi reddedildi, iade'); }
  q.status = ok ? 'ok' : 'no'; q.done = Date.now(); mark('req:' + id);
  log(q.user, `${q.type === 'dep' ? 'Yükleme' : 'Çekim'} talebi ${ok ? 'onaylandı' : 'reddedildi'} ($${q.type === 'dep' && ok ? q.final : q.amount})`); notify(q.user); push(); return { ok: 1 };
}
function checkWins(r) {
  const live = r.deck.map(c => cards.get(c)), done = new Set([...r.win.c1, ...r.win.c2, ...r.win.t]);
  for (const [k, min] of [['c1', 1], ['c2', 2], ['t', 3]]) {
    if (r.win[k].length) continue;
    const w = live.filter(c => !done.has(c.code) && rowsDone(c, r) >= min);
    if (w.length) { r.win[k] = w.map(c => c.code); w.forEach(c => done.add(c.code)); if (!quiet) w.forEach(c => c.owner && log(c.owner, `${LBL[k]} kazandı (masa $${c.price}, kart ${c.n})`)); }
  }
  if (r.win.t.length) r.status = 'finished';
}
function replay(t, list) {
  const r = t.round; quiet = true; r.drawn = []; r.win = { c1: [], c2: [], t: [] }; r.status = list.length ? 'running' : 'waiting';
  if (!list.length) r.prizes = null;
  for (const n of list) { r.drawn.push(n); checkWins(r); }
  quiet = false; if (r.status === 'finished') stopAuto(t);
  settle(r);
}
function draw(t) {
  const r = t.round; if (r.status === 'finished') return;
  if (!r.drawn.length) r.prizes = prz(r);
  const left = Array.from({ length: 90 }, (_, i) => i + 1).filter(n => !r.drawn.includes(n));
  r.status = 'running'; r.drawn.push(left[rnd(left.length)]); checkWins(r);
  if (r.status === 'finished') stopAuto(t);
  settle(r); emitT(t);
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
  const on = new Set([...io.sockets.sockets.values()].map(x => x.user).filter(Boolean)), st = {};
  const U = k => st[k] = st[k] || { dep: 0, wd: 0, pend: 0 };
  reqs.forEach(q => { const a = U(q.user); if (q.type === 'dep' && q.status === 'ok') a.dep += q.final; if (q.type === 'wd') { if (q.status === 'ok') a.wd += q.amount; if (q.status === 'pending') a.pend += q.amount; } });
  return { pool, store: db ? 'db' : 'bellek',
    tables: TB.map(t => ({ ...pubT(t), tid: t.id, players: [...t.seats].map(u => { const mine = t.round.deck.map(k => cards.get(k)).filter(c => c.owner === u); return { name: users.get(u).name, n: mine.map(c => c.n).join(', '), wins: mine.flatMap(winsOf) }; }) })),
    reqs: [...reqs.values()].sort((a, b) => b.t - a.t).slice(0, 60).map(q => ({ ...q, name: (users.get(q.user) || {}).name })),
    users: [...users.values()].map(u => { const a = U(u.key), tx = u.tx || []; return { key: u.key, name: u.name, since: u.t, online: on.has(u.key), log: (logs[u.key] || []).slice(-40), balance: u.balance || 0, dep: a.dep, wd: a.wd, pend: a.pend,
      spent: -tx.filter(x => x.type === 'card').reduce((n, x) => n + x.amt, 0), won: tx.filter(x => x.type === 'prize').reduce((n, x) => n + x.amt, 0), tx: tx.slice(-40).reverse(),
      cards: [...cards.values()].filter(c => c.owner === u.key).map(c => ({ n: c.n, t: c.t, price: c.price, cur: TB.some(t => t.round.id === c.round), grid: c.grid, drawn: rounds.get(c.round).drawn, wins: winsOf(c) })) }; }) };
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
    const salt = crypto.randomBytes(8).toString('hex'), u = { key, name, salt, hash: hash(pw, salt), t: Date.now(), balance: 0, tx: [] };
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
      if (!t.seats.has(s.user) && (users.get(s.user).balance || 0) < t.price) return cb({ err: 'Bakiyen yetersiz. Önce bakiye yükle.' });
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
    if (t.round.deck.filter(k => cards.get(k).owner === s.user).length >= 2) return cb({ err: 'En fazla 2 kart alabilirsin.' });
    const c = cards.get(t.round.deck[(+n || 0) - 1]); if (!c || c.owner) return cb({ err: 'Bu kart alınmış.' });
    if ((users.get(s.user).balance || 0) < t.price) return cb({ err: 'Yetersiz bakiye. Önce bakiye yükle.' });
    credit(s.user, -t.price, 'card', `Kart ${c.n} (masa $${t.price})`); c.owner = s.user; c.t = Date.now(); log(s.user, `Kart ${c.n} aldı (masa $${t.price})`); emitT(t); cb({ ok: 1 });
  });
  s.on('mine', (scope, cb) => {
    if (!s.user) return cb([]);
    const t = scope === 'table' ? tbl(s) : null;
    cb([...cards.values()].filter(c => c.owner === s.user && (scope !== 'table' || (t && t.round.deck.includes(c.code)))).sort((a, b) => scope === 'table' ? a.t - b.t : b.t - a.t).slice(0, 6)
      .map(c => ({ n: c.n, price: c.price, grid: c.grid, drawn: rounds.get(c.round).drawn, wins: winsOf(c) })));
  });

  s.on('me', (_, cb) => cb(s.user ? meOf(s.user) : null));
  s.on('dep', ({ amount } = {}, cb) => cb(s.user ? addReq(s.user, 'dep', amount) : { err: 'Önce giriş yap.' }));
  s.on('wd', ({ amount } = {}, cb) => cb(s.user ? addReq(s.user, 'wd', amount) : { err: 'Önce giriş yap.' }));

  s.on('admin:auth', (pw, cb) => { s.admin = pw === PW; cb(s.admin); });
  const adm = (ev, fn) => s.on(ev, (d, cb) => s.admin && fn(d || {}, cb || (() => {})));
  const T = id => TB.find(x => x.id === id);
  adm('admin:data', (_, cb) => cb(adminData()));
  adm('admin:draw', ({ t }) => T(t) && draw(T(t)));
  adm('admin:undo', ({ t }) => { const x = T(t); if (x) { replay(x, x.round.drawn.slice(0, -1)); emitT(x); } });
  adm('admin:auto', ({ t, on, sec }) => { const x = T(t); if (!x) return; stopAuto(x); if (on) x.auto = setInterval(() => draw(x), Math.max(3, +sec || 8) * 1000); emitT(x); });
  adm('admin:new', ({ t }, cb) => {
    const x = T(t); if (!x) return; const r = x.round;
    if (r.status === 'running') return cb({ err: 'Tur bitmedi. Önce turu bitir.' });
    if (r.status === 'waiting') { r.deck.map(k => cards.get(k)).filter(c => c.owner).forEach(c => { credit(c.owner, c.price, 'card', `Tur iptal, kart ${c.n} iadesi`); c.owner = null; }); mark('round:' + r.id); }
    newRound(x); emitT(x); cb({ ok: 1 });
  });
  adm('admin:cfg', p => { const v = +p.pool; if (p.pool !== '' && v >= 0 && v <= 300) { pool = v; mark('cfg'); } TB.forEach(emitT); });
  adm('admin:req', ({ id, ok, amount }, cb) => cb(procReq(+id, !!ok, amount)));
  adm('admin:adjust', ({ user, amount, note }) => { const a = Math.trunc(+amount); if (users.has(user) && a) { credit(user, a, 'adj', 'Yetkili düzeltmesi: ' + (note || '-')); log(user, `Bakiye düzeltildi (${a > 0 ? '+' : ''}${a}): ${note || '-'}`); push(); } });
  adm('admin:export', (_, cb) => cb(JSON.stringify({ users: [...users.values()], cards: [...cards.values()], rounds: [...rounds.values()], reqs: [...reqs.values()], logs, pool, cur: Object.fromEntries(TB.map(t => [t.id, t.round.id])) })));
  adm('admin:import', (txt, cb) => {
    try {
      const d = JSON.parse(txt);
      users = new Map(d.users.map(u => [u.key, { balance: 0, tx: [], ...u }])); reqs = new Map((d.reqs || []).map(q => [q.id, q])); cards = new Map(d.cards.map(c => [c.code, c])); rounds = new Map(d.rounds.map(r => [r.id, r]));
      logs = d.logs || {}; pool = d.pool || 100; TB.forEach(t => { t.round = rounds.get((d.cur || {})[t.id]); if (!t.round) newRound(t); stopAuto(t); t.seats.clear(); });
      users.forEach(u => mark('user:' + u.key)); reqs.forEach(q => mark('req:' + q.id)); rounds.forEach(r => mark('round:' + r.id)); Object.keys(logs).forEach(k => mark('logs:' + k)); mark('cfg'); TB.forEach(emitT); cb(true);
    } catch (e) { cb(false); }
  });
});
init().then(() => srv.listen(process.env.PORT || 3000, () => console.log('Tombala hazır, kayıt:', db ? 'veritabanı' : 'bellek')));
