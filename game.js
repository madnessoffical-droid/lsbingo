const s = io(), $ = i => document.getElementById(i), K = { c1: '1. çinko', c2: '2. çinko', t: 'Tombala' };
const money = n => '$' + (+n || 0).toLocaleString('tr-TR'), show = v => ['land', 'auth', 'lobby', 'game'].forEach(x => $(x).hidden = x !== v);
const ST = { waiting: 'bekliyor', running: 'oynanıyor', finished: 'bitti' };
let st = { id: 0, drawn: [], prizes: {}, win: { c1: [], c2: [], t: [] } }, snd = false, ac, inTable = false, sat = false;
const HUE = [8, 30, 50, 95, 150, 185, 215, 262, 320], col = n => n < 10 ? 0 : n === 90 ? 8 : Math.floor(n / 10), rowOf = n => n === 90 ? 11 : n < 10 ? n + 1 : n % 10 + 1;
for (let i = 1; i <= 90; i++) $('board').insertAdjacentHTML('beforeend', `<i style="grid-area:${rowOf(i)}/${col(i) + 1};--h:${HUE[col(i)]}">${i}</i>`);
const ONES = ['', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz'], TENS = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan'];
const sayNum = n => TENS[Math.floor(n / 10)] + (n % 10 ? (n >= 10 ? ' ' : '') + ONES[n % 10] : '') + (n >= 10 ? '. ' + String(n).split('').map(d => ONES[+d] || 'sıfır').join(' ') : '');
function say(t) {
  if (!snd) return;
  try {
    ac = ac || new AudioContext(); const o = ac.createOscillator(); o.connect(ac.destination); o.frequency.value = 660; o.start(); o.stop(ac.currentTime + .15);
    const u = new SpeechSynthesisUtterance(t); u.lang = 'tr-TR'; u.rate = .85;
    const v = speechSynthesis.getVoices().find(v => /^tr/i.test(v.lang)); if (v) u.voice = v;
    speechSynthesis.speak(u);
  } catch (e) {}
}
$('snd').onclick = () => {
  snd = !snd; let m = 'Sesi aç';
  if (snd) { m = 'Ses açık'; try { if (!speechSynthesis.getVoices().some(v => /^tr/i.test(v.lang))) m += ' (Türkçe ses yok)'; } catch (e) { m += ' (konuşma desteklenmiyor)'; } say('Ses açık'); }
  $('snd').textContent = m;
};
const grid = (g, drawn, cls) => `<table class="${cls || ''}">${g.map(r => '<tr>' + r.map(v => `<td class="${!v ? 'blank' : drawn.includes(v) ? 'hit' : ''}">${v || ''}</td>`).join('') + '</tr>').join('')}</table>`;
const cardHTML = c => `<div class="panel"><h2>Masa ${money(c.price)}, kart ${c.n}</h2>${grid(c.grid, c.drawn)}` + c.wins.map(w => `<div class="win">${K[w.k]} kazandın: ${money(w.amount)}<br>${w.paid ? 'Bakiyene işlendi' : 'Tur bitince bakiyene işlenecek'}</div>`).join('') + '</div>';
const loadMine = () => s.emit('mine', 0, l => $('mine2').innerHTML = l.map(cardHTML).join('') || '<p>Henüz kartın yok.</p>');
const loadTable = () => s.emit('mine', 'table', l => { $('mine').className = l.length > 1 ? 'two' : ''; $('mine').innerHTML = l.map(cardHTML).join(''); });
const dk = c => `<div class="dk ${c.owner ? 'taken' : ''}"><b>Kart ${c.n}</b>${grid(c.grid, [], 'mini')}${c.owner ? `<small>${c.mine ? 'Senin kartın' : c.owner}</small>` : `<button data-pick="${c.n}">Bu kartı al</button>`}</div>`;
function refresh() {
  s.emit('deck', 0, d => { const can = sat && d && st.status === 'waiting' && d.filter(c => c.mine).length < 2; $('deck').hidden = !can; $('boardp').hidden = !!can; if (can) $('deck').innerHTML = `<h2>Kart seç (${money(st.price)}, en fazla 2 kart)</h2><div id="deckg">${d.map(dk).join('')}</div>`; });
  loadTable();
}
s.on('lobby', L => $('tl').innerHTML = L.map(t => `<div class="tbl"><div class="tp"><b>${money(t.price)}</b><span class="pill ${t.status}">${ST[t.status]}</span></div><div class="seats" title="${t.seats}/${t.max} oyuncu">${Array.from({ length: t.max }, (_, i) => `<i class="${i < t.seats ? 'on' : ''}"></i>`).join('')}</div><p>${t.seats}/${t.max} oyuncu, ${t.picked}/24 kart alındı</p><button data-j="${t.id}" ${t.status !== 'waiting' || t.seats >= t.max ? 'disabled' : ''}>Katıl</button><button data-w="${t.id}" class="alt">İzle</button></div>`).join(''));
s.on('state', n => {
  const old = st, last = n.drawn[n.drawn.length - 1], same = n.id === old.id; st = n;
  if (!same && old.id && sat) { inTable = sat = false; show('lobby'); loadMine(); return; }
  $('ball').textContent = last || '—'; $('ball').style.setProperty('--h', last ? HUE[col(last)] : 220);
  if (same && n.drawn.length > old.drawn.length) { $('ball').classList.remove('pop'); void $('ball').offsetWidth; $('ball').classList.add('pop'); say(sayNum(last)); }
  $('hist').innerHTML = n.drawn.slice(-9, -1).reverse().map(x => `<b style="--h:${HUE[col(x)]}">${x}</b>`).join('');
  document.querySelectorAll('#board i').forEach((e, i) => e.className = n.drawn.includes(i + 1) ? (i + 1 === last ? 'last' : 'on') : '');
  $('prizes').innerHTML = Object.keys(K).map(k => `<div><small>${K[k]}</small><strong>${money(n.prizes[k])}</strong><em>${n.win[k].length ? n.win[k].join(', ') : 'Henüz yok'}</em></div>`).join('');
  $('stat').textContent = `Masa ${money(n.price)}: ${n.drawn.length}/90 çekildi, ${n.count}/24 kart`;
  let t = n.status === 'waiting' ? 'Kartlar seçiliyor.' : n.status === 'finished' ? 'Tombala! Tur bitti.' : `${last} geldi.`;
  for (const k in K) if (n.win[k].length && !old.win[k].length && same) { t = `${K[k]}: ${n.win[k].join(', ')}!`; say(t); }
  $('ticker').textContent = t;
  if (inTable) refresh();
});
const QS = { pending: 'bekliyor', ok: 'onaylandı', no: 'reddedildi' };
const renderMe = m => {
  if (!m) return; $('bal').textContent = $('bal2').textContent = 'Bakiye: ' + money(m.balance); $('bal').textContent = money(m.balance);
  $('rq').innerHTML = m.reqs.map(q => `<div class="row">${q.type === 'dep' ? 'Yükleme' : 'Çekim'} ${money(q.amount)}: ${QS[q.status]}${q.type === 'dep' && q.status === 'ok' && q.final !== q.amount ? ` (${money(q.final)} işlendi)` : ''}</div>`).join('') || '<p>Talep yok.</p>';
  $('tx').innerHTML = m.tx.map(x => `<div class="row">${new Date(x.t).toLocaleString('tr-TR')} ${x.amt >= 0 ? '+' : '-'}${money(Math.abs(x.amt))} ${x.note} (bakiye ${money(x.bal)})</div>`).join('') || '<p>Hareket yok.</p>';
};
s.on('me', renderMe); const loadMe = () => s.emit('me', 0, renderMe);
$('dep').onclick = () => { const a = prompt('Yüklemek istediğin tutar ($)'); if (a) s.emit('dep', { amount: a }, r => alert(r.err || 'Talebin gönderildi. Yetkili onaylayınca bakiyene işlenir.')); };
$('wd').onclick = () => { const a = prompt('Çekmek istediğin tutar ($). En fazla bakiyen kadar.'); if (a) s.emit('wd', { amount: a }, r => alert(r.err || 'Çekim talebin gönderildi. Tutar bakiyenden ayrıldı, yetkili onaylayınca ödenecek.')); };
function enter(r) { try { localStorage.tk = r.token; } catch (e) {} $('who').textContent = r.name; show(inTable ? 'game' : 'lobby'); loadMine(); loadMe(); }
const join = (id, sit) => {
  const prev = { st, inTable, sat };
  st = { id: 0, drawn: [], prizes: {}, win: { c1: [], c2: [], t: [] } }; inTable = true; sat = sit;
  s.emit('join', { id, sit }, r => { if (r.err) { ({ st, inTable, sat } = prev); return alert(r.err); } show('game'); refresh(); });
};
$('bingo').onclick = () => show('auth');
$('af').onsubmit = e => e.preventDefault();
document.querySelectorAll('#af button').forEach(b => b.onclick = () => s.emit(b.dataset.m, { name: $('an').value, pw: $('ap').value }, r => r.err ? $('am').textContent = r.err : enter(r)));
s.on('connect', () => { let t; try { t = localStorage.tk; } catch (e) {} if (t) s.emit('resume', t, r => r.ok ? enter({ name: r.name, token: t }) : !$('lobby').hidden && location.reload()); });
$('back').onclick = () => { s.emit('leave'); inTable = sat = false; show('lobby'); loadMine(); };
$('out').onclick = () => { try { s.emit('logout', localStorage.tk); localStorage.removeItem('tk'); } catch (e) {} location.reload(); };
document.onkeydown = e => { if (e.key === 'Escape') $('rules').hidden = true; };
document.onclick = e => {
  if (e.target.id === 'rules') $('rules').hidden = true;
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if ('rules' in d) $('rules').hidden = false; else if ('close' in d) $('rules').hidden = true; else if (d.j) join(d.j, true); else if (d.w) join(d.w, false);
  else if (d.pick && confirm(`Kart ${d.pick} alınsın mı? ${money(st.price)} bakiyenden düşer.`)) s.emit('pick', +d.pick, r => r.err && alert(r.err));
};
