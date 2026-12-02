const s = io(), $ = i => document.getElementById(i), K = { c1: '1. çinko', c2: '2. çinko', t: 'Tombala' };
const money = n => '$' + (+n || 0).toLocaleString('tr-TR');
let st = { id: 0, drawn: [], prizes: {}, win: { c1: [], c2: [], t: [] } }, me = null, snd = false, ac;
for (let i = 1; i <= 90; i++) $('board').insertAdjacentHTML('beforeend', `<i>${i}</i>`);
function say(t) {
  if (!snd) return;
  try { ac = ac || new AudioContext(); const o = ac.createOscillator(); o.connect(ac.destination); o.frequency.value = 660; o.start(); o.stop(ac.currentTime + .15);
    const u = new SpeechSynthesisUtterance(t); u.lang = 'tr-TR'; speechSynthesis.speak(u); } catch (e) {}
}
$('snd').onclick = () => { snd = !snd; $('snd').textContent = snd ? 'Ses açık' : 'Sesi aç'; };
s.on('state', n => {
  const old = st, last = n.drawn[n.drawn.length - 1], same = n.id === old.id; st = n;
  $('ball').textContent = last || '—';
  if (same && n.drawn.length > old.drawn.length) { $('ball').classList.remove('pop'); void $('ball').offsetWidth; $('ball').classList.add('pop'); say(String(last)); }
  $('hist').innerHTML = n.drawn.slice(-9, -1).reverse().map(x => `<b>${x}</b>`).join('');
  document.querySelectorAll('#board i').forEach((e, i) => e.className = n.drawn.includes(i + 1) ? (i + 1 === last ? 'last' : 'on') : '');
  $('prizes').innerHTML = Object.keys(K).map(k => `<div><small>${K[k]}</small><strong>${money(n.prizes[k])}</strong><em>${n.win[k].length ? n.win[k].join(', ') : 'Henüz yok'}</em></div>`).join('');
  $('stat').textContent = `${n.drawn.length}/90 çekildi, ${n.count} kart`;
  let t = n.status === 'waiting' ? 'Tur başlamak üzere.' : n.status === 'finished' ? 'Tombala! Tur bitti.' : `${last} geldi.`;
  for (const k in K) if (n.win[k].length && !old.win[k].length && same) { t = `${K[k]}: ${n.win[k].join(', ')}!`; say(t); }
  $('ticker').textContent = t;
  if (me) look();
});
function look() {
  s.emit('lookup', me, r => {
    const m = $('mine');
    if (r.err) { $('msg').textContent = r.err; me = null; m.hidden = true; return; }
    $('msg').textContent = ''; m.hidden = false;
    m.innerHTML = `<h2>${r.name || me.code}</h2><table>${r.card.map(row => '<tr>' + row.map(v => `<td class="${!v ? 'blank' : st.drawn.includes(v) ? 'hit' : ''}">${v || ''}</td>`).join('') + '</tr>').join('')}</table>` +
      r.wins.map(w => `<div class="win">${K[w.k]} kazandın: ${money(w.amount)}<br>${w.paid ? 'Ödendi' : 'Ödenmedi. Bu ekranı yetkiliye göster.'}</div>`).join('');
  });
}
$('f').onsubmit = e => { e.preventDefault(); me = { code: $('code').value, name: $('name').value }; look(); };
