const s = io(), $ = i => document.getElementById(i), K = { c1: '1. çinko', c2: '2. çinko', t: 'Tombala' };
const money = n => '$' + (+n || 0).toLocaleString('tr-TR');
let st = { id: 0, drawn: [], prizes: {}, win: { c1: [], c2: [], t: [] } }, me = null, snd = false, ac;
for (let i = 1; i <= 90; i++) $('board').insertAdjacentHTML('beforeend', `<i>${i}</i>`);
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
s.on('state', n => {
  const old = st, last = n.drawn[n.drawn.length - 1], same = n.id === old.id; st = n;
  $('ball').textContent = last || '—';
  if (same && n.drawn.length > old.drawn.length) { $('ball').classList.remove('pop'); void $('ball').offsetWidth; $('ball').classList.add('pop'); say(sayNum(last)); }
  $('hist').innerHTML = n.drawn.slice(-9, -1).reverse().map(x => `<b>${x}</b>`).join('');
  document.querySelectorAll('#board i').forEach((e, i) => e.className = n.drawn.includes(i + 1) ? (i + 1 === last ? 'last' : 'on') : '');
  $('prizes').innerHTML = Object.keys(K).map(k => `<div><small>${K[k]}</small><strong>${money(n.prizes[k])}</strong><em>${n.win[k].length ? n.win[k].join(', ') : 'Henüz yok'}</em></div>`).join('');
  $('stat').textContent = `${n.drawn.length}/90 çekildi, ${n.count} kart`;
  let t = n.status === 'waiting' ? 'Tur başlamak üzere.' : n.status === 'finished' ? (n.win.t.length ? 'Tombala! Tur bitti.' : 'Tur bitti. Tombala çıkmadı.') : `${last} geldi.`;
  for (const k in K) if (n.win[k].length && !old.win[k].length && same) { t = `${K[k]}: ${n.win[k].join(', ')}!`; say(t); }
  $('ticker').textContent = t;
  refresh();
});
let codes = []; try { codes = JSON.parse(localStorage.cd || '[]'); } catch (e) {}
function refresh() {
  if (!codes.length) return;
  s.emit('mine', codes, list => $('mine').innerHTML = list.map(c => `<div class="panel"><h2>${c.code}</h2><table>${c.grid.map(row => '<tr>' + row.map(v => `<td class="${!v ? 'blank' : c.drawn.includes(v) ? 'hit' : ''}">${v || ''}</td>`).join('') + '</tr>').join('')}</table>` +
    c.wins.map(w => `<div class="win">${K[w.k]} kazandın: ${money(w.amount)}<br>${w.paid ? 'Ödendi' : 'Ödenmedi. Yetkiliye bildir.'}</div>`).join('') + '</div>').join(''));
}
function enter(r) { try { localStorage.tk = r.token; } catch (e) {} $('land').hidden = $('auth').hidden = true; $('game').hidden = false; $('who').textContent = r.name; refresh(); }
$('bingo').onclick = () => { $('land').hidden = true; $('auth').hidden = false; };
$('af').onsubmit = e => e.preventDefault();
document.querySelectorAll('#af button').forEach(b => b.onclick = () => s.emit(b.dataset.m, { name: $('an').value, pw: $('ap').value }, r => r.err ? $('am').textContent = r.err : enter(r)));
s.on('connect', () => { let t; try { t = localStorage.tk; } catch (e) {} if (t) s.emit('resume', t, r => r.ok ? enter({ name: r.name, token: t }) : !$('game').hidden && location.reload()); });
$('f').onsubmit = e => {
  e.preventDefault(); const c = $('code').value.trim().toUpperCase();
  s.emit('addcard', c, r => { if (r.err) return $('msg').textContent = r.err; $('msg').textContent = ''; if (!codes.includes(c)) codes.push(c); try { localStorage.cd = JSON.stringify(codes); } catch (e) {} $('code').value = ''; refresh(); });
};
$('out').onclick = () => { try { s.emit('logout', localStorage.tk); localStorage.removeItem('tk'); localStorage.removeItem('cd'); } catch (e) {} location.reload(); };
