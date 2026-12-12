const s = io(), $ = i => document.getElementById(i), K = { c1: '1. çinko', c2: '2. çinko', t: 'Tombala' };
const money = n => '$' + (+n || 0).toLocaleString('tr-TR'), ST = { waiting: 'kartlar alınıyor', running: 'oynanıyor', finished: 'bitti' };
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const show = v => ['lobby', 'game'].forEach(x => $(x).hidden = x !== v);
const EMPTY = () => ({ id: 0, table: '', status: 'waiting', drawn: [], prizes: {}, win: { c1: [], c2: [], t: [] }, cards: [] });
let st = EMPTY(), tid = '', snd = false, ac;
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
s.on('lobby', L => $('tl').innerHTML = L.map(t => `<div class="tbl"><div class="tp"><b>${money(t.price)}</b><span class="pill ${t.status}">${ST[t.status]}</span></div><p>${t.players}/${t.max} oyuncu, ${t.picked}/24 kart alındı</p><button data-w="${t.id}">Ekranı aç</button></div>`).join(''));
s.on('state', n => {
  if (n.table !== tid) return;
  const old = st, last = n.drawn[n.drawn.length - 1], same = n.id === old.id; st = n;
  $('ball').textContent = last || '—'; $('ball').style.setProperty('--h', last ? HUE[col(last)] : 220);
  if (same && n.drawn.length > old.drawn.length) { $('ball').classList.remove('pop'); void $('ball').offsetWidth; $('ball').classList.add('pop'); say(sayNum(last)); }
  $('hist').innerHTML = n.drawn.slice(-9, -1).reverse().map(x => `<b style="--h:${HUE[col(x)]}">${x}</b>`).join('');
  document.querySelectorAll('#board i').forEach((e, i) => e.className = n.drawn.includes(i + 1) ? (i + 1 === last ? 'last' : 'on') : '');
  $('prizes').innerHTML = Object.keys(K).map(k => `<div><small>${K[k]}</small><strong>${money(n.prizes[k])}</strong><em>${n.win[k].length ? esc(n.win[k].join(', ')) : 'Henüz yok'}</em></div>`).join('');
  $('stat').textContent = `Masa ${money(n.price)}: ${n.drawn.length}/90 çekildi, ${n.count}/24 kart`;
  let t = n.status === 'waiting' ? 'Kartlar seçiliyor.' : n.status === 'finished' ? 'Tombala! Tur bitti.' : `${last} geldi.`;
  for (const k in K) if (n.win[k].length && !old.win[k].length && same) { t = `${K[k]}: ${n.win[k].join(', ')}!`; say(t); }
  $('ticker').textContent = t;
  const wait = n.status === 'waiting', list = wait ? n.cards : n.cards.filter(c => c.owner);
  $('cards').classList.toggle('dense', list.length > 8); document.querySelector('.stage').classList.toggle('pick', wait); $('cards').style.setProperty('--cw', (wait ? 190 : list.length <= 6 ? 260 : list.length <= 12 ? 210 : 165) + 'px');
  $('cards').innerHTML = list.map(c => `<div class="ct ${wait && c.owner ? 'taken' : ''} ${c.w.length ? 'won' : ''}"><div class="ch"><b>Kart ${c.n}</b><span>${esc(c.owner || (wait ? 'boş' : 'kasa'))}</span>${c.w.map(k => `<em>${K[k]}</em>`).join('')}</div>${grid(c.grid, n.drawn, 'mini')}</div>`).join('') || '<p>Bu turda kart alınmadı.</p>';
});
const open = id => { tid = ['t250', 't500', 't1000'].includes(id) ? id : ''; st = EMPTY(); show(tid ? 'game' : 'lobby'); s.emit('watch', { id: tid }); };
window.onhashchange = () => open(location.hash.slice(1));
s.on('connect', () => open(location.hash.slice(1)));
$('back').onclick = () => { location.hash = ''; };
document.onkeydown = e => { if (e.key === 'Escape') $('rules').hidden = true; };
document.onclick = e => {
  if (e.target.id === 'rules') $('rules').hidden = true;
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if ('rules' in d) $('rules').hidden = false; else if ('close' in d) $('rules').hidden = true; else if (d.w) location.hash = d.w;
};
