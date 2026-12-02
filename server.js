const express = require('express'), http = require('http'), { Server } = require('socket.io');
const app = express(), srv = http.createServer(app), io = new Server(srv);
const PW = process.env.ADMIN_PASSWORD || 'admin123';
app.use(express.static(__dirname, { index: 'index.html', dotfiles: 'ignore' }));
app.get('/health', (_, r) => r.send('ok'));

const rnd = n => Math.floor(Math.random() * n);
const newRound = (p = {}) => ({ id: Date.now(), status: 'waiting', drawn: [], prizes: { c1: +p.c1 || 0, c2: +p.c2 || 0, t: +p.t || 0 }, win: { c1: [], c2: [], t: [] } });
let round = newRound(), cards = new Map(), auto = null;
const stopAuto = () => { clearInterval(auto); auto = null; };

// Gerçek tombala kartı: 3 satır x 9 sütun, satır başına 5 sayı, sütun başına 1-3 sayı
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
const rowsDone = c => c.grid.filter(r => r.filter(Boolean).every(n => round.drawn.includes(n))).length;

function checkWins() {
  const live = [...cards.values()];
  const stage = (k, min) => { if (round.win[k].length) return; const w = live.filter(c => rowsDone(c) >= min).map(c => c.code); if (w.length) round.win[k] = w; };
  stage('c1', 1); stage('c2', 2); stage('t', 3);
  if (round.win.t.length) { round.status = 'finished'; stopAuto(); }
}
function replay(list) {
  round.drawn = []; round.win = { c1: [], c2: [], t: [] }; round.status = list.length ? 'running' : 'waiting';
  for (const n of list) { round.drawn.push(n); checkWins(); }
}
function draw() {
  if (round.status === 'finished') return;
  const left = Array.from({ length: 90 }, (_, i) => i + 1).filter(n => !round.drawn.includes(n));
  if (!left.length) return stopAuto();
  round.status = 'running'; round.drawn.push(left[rnd(left.length)]);
  checkWins(); io.emit('state', pub());
}
const label = c => (cards.get(c) || {}).name || '…' + c.slice(-3);
const pub = () => ({ id: round.id, status: round.status, drawn: round.drawn, prizes: round.prizes, count: cards.size, auto: !!auto,
  win: Object.fromEntries(Object.entries(round.win).map(([k, v]) => [k, v.map(label)])) });
const myWins = cd => ['c1', 'c2', 't'].filter(k => round.win[k].includes(cd.code))
  .map(k => ({ k, amount: Math.floor(round.prizes[k] / round.win[k].length), paid: !!cd.paid[k] }));

io.on('connection', s => {
  s.fails = 0; s.lock = 0; s.emit('state', pub());
  s.on('lookup', ({ code, name } = {}, cb) => {
    if (Date.now() < s.lock) return cb({ err: 'Ekran kilitli. 30 saniye bekle.' });
    const cd = cards.get(String(code || '').trim().toUpperCase());
    if (!cd || (cd.name && cd.name.toLowerCase() !== String(name || '').trim().toLowerCase())) {
      if (++s.fails >= 5) { s.lock = Date.now() + 30000; s.fails = 0; }
      return cb({ err: 'Kod veya isim hatalı.' });
    }
    s.fails = 0; cb({ card: cd.grid, name: cd.name, wins: myWins(cd) });
  });
  s.on('admin:auth', (pw, cb) => { s.admin = pw === PW; cb(s.admin); });
  const adm = (ev, fn) => s.on(ev, (d, cb) => s.admin && fn(d || {}, cb || (() => {})));
  adm('admin:draw', () => draw());
  adm('admin:undo', () => { replay(round.drawn.slice(0, -1)); io.emit('state', pub()); });
  adm('admin:auto', ({ on, sec }) => { stopAuto(); if (on) auto = setInterval(draw, Math.max(3, +sec || 8) * 1000); io.emit('state', pub()); });
  adm('admin:new', p => { stopAuto(); cards.clear(); round = newRound(p); io.emit('state', pub()); });
  adm('admin:cards', ({ n, name }, cb) => {
    const out = [];
    for (let i = 0; i < Math.min(+n || 1, 50); i++) { const c = newCode(); cards.set(c, { code: c, name: String(name || '').trim(), grid: makeGrid(), paid: {} }); out.push(c); }
    io.emit('state', pub()); cb(out);
  });
  adm('admin:list', (_, cb) => cb([...cards.values()].map(c => ({ code: c.code, name: c.name, wins: myWins(c) }))));
  adm('admin:pay', ({ code, k }) => { const c = cards.get(code); if (c) c.paid[k] = !c.paid[k]; });
  adm('admin:del', ({ code }) => { cards.delete(code); replay(round.drawn.slice()); io.emit('state', pub()); });
});
srv.listen(process.env.PORT || 3000, () => console.log('Tombala hazır'));
