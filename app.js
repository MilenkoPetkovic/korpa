import { appleLink, DEFAULTS, googleLink, kmBetween, planTrips, priceTable, quote } from './planner.js';
import { find, makeIndex } from './search.js';

const $ = id => document.getElementById(id);
const today = new Date().toLocaleDateString('sv');  // local date as 2026-12-27
const SAMPLE = [['mleko', 2], ['jogurt', 1], ['jaja', 1], ['hleb', 2], ['krompir', 2], ['banane', 1], ['pileci-file', 1],
  ['testenina', 1], ['ulje', 1], ['kafa-200', 1], ['toalet-10', 1], ['sudovi', 1]];

let catalog, index, shops, byKey;
const tables = new Map();
// items: {any: generic id, qty} or {key: product key, name, qty}
const state = { tab: 'place', home: null, radius: 10, off: [], items: [], basket: 'cheapest', settings: {} };
try { Object.assign(state, JSON.parse(localStorage.getItem('korpa') ?? '{}')); } catch { /* start fresh */ }
const save = () => { try { localStorage.setItem('korpa', JSON.stringify(state)); } catch { /* private mode */ } };

// Names come from data files, so everything goes in as text.
function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n && k !== 'list') n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...children.flat().filter(c => c !== null && c !== undefined && c !== false));
  return n;
}
const din = x => x.toLocaleString('sr-Latn-RS', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = x => Math.round(x).toLocaleString('sr-Latn-RS');
const date = iso => { const [y, m, d] = iso.split('-').map(Number); return `${d}. ${m}. ${y}.`; };
const daysOld = iso => Math.round((new Date(today) - new Date(iso)) / 864e5);
function count(n, one, few, many) {  // 1 lanac, 2 lanca, 5 lanaca
  const a = n % 10, b = n % 100;
  return `${n} ${a === 1 && b !== 11 ? one : a > 1 && a < 5 && (b < 12 || b > 14) ? few : many}`;
}
const listOf = id => catalog.lists.find(l => l.id === id);

/* Shops and prices nearby */
const inRange = () => state.home ? shops.filter(s => kmBetween(state.home, s.at) <= state.radius) : [];
const nearby = () => inRange().filter(s => !state.off.includes(s.list));
const nearLists = () => [...new Set(nearby().map(s => s.list))];

async function loadPrices() {
  await Promise.all(nearLists().filter(l => !tables.has(l)).map(async l => {
    const r = await fetch(`data/prices/${l}.json`);
    if (!r.ok) throw new Error(`${l}: ${r.status}`);
    tables.set(l, priceTable(await r.json(), today));
  }));
}
const nearTables = () => nearLists().map(l => tables.get(l)).filter(Boolean);

function fullItem(it) {
  if (it.any) {
    const g = catalog.generics.find(g => g.id === it.any);
    return g && { ...it, name: g.name, members: g.p };
  }
  return byKey.has(it.key) ? { ...it, product: byKey.get(it.key) } : null;
}

/* Location */
let map, circle, pin, dots;
function drawMap() {
  if (!map) {
    map = L.map('map', { preferCanvas: true }).setView(state.home ?? [44.0, 20.9], state.home ? 12 : 7);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
    map.on('click', e => setHome([e.latlng.lat, e.latlng.lng]));
  }
  map.invalidateSize();
  for (const x of [circle, pin, dots]) x?.remove();
  if (!state.home) return;
  circle = L.circle(state.home, { radius: state.radius * 1000, color: '#161616', weight: 2, fillOpacity: .04, interactive: false }).addTo(map);
  dots = L.layerGroup(nearby().map(s => L.circleMarker(s.at, { radius: 5, color: '#161616', weight: 1, fillColor: '#ffd500', fillOpacity: 1 })
    .bindPopup(() => el('div', {}, el('strong', {}, listOf(s.list).name), el('br'), s.address || 'Adresa nije upisana')))).addTo(map);
  pin = L.marker(state.home, { icon: L.divIcon({ className: 'home', iconSize: [20, 20] }), keyboard: false }).addTo(map);
  map.fitBounds(circle.getBounds(), { animate: false });
}

function setHome(home) {
  state.home = home;
  save(); drawPlace(); refresh();
}

function drawPlace() {
  $('radius').value = state.radius;
  $('radiusOut').textContent = `${state.radius} km`;
  const all = inRange(), per = new Map();
  for (const s of all) per.set(s.list, (per.get(s.list) ?? 0) + 1);
  $('chainsTitle').textContent = !state.home ? '' : all.length
    ? `${count(all.length, 'prodavnica', 'prodavnice', 'prodavnica')} u krugu od ${state.radius} km`
    : `Nema prodavnica u krugu od ${state.radius} km. Povećaj krug ili izaberi drugo mesto.`;
  $('chainsHint').hidden = !all.length;
  $('chains').replaceChildren(...[...per].sort((a, b) => b[1] - a[1]).map(([id, n]) => el('button', {
    'aria-pressed': String(!state.off.includes(id)),
    onclick() {
      state.off = state.off.includes(id) ? state.off.filter(x => x !== id) : [...state.off, id];
      save(); drawPlace(); refresh();
    },
  }, `${listOf(id).name} (${n})`)));
  if (!$('place').hidden) drawMap();
}

$('locate').onclick = () => {
  const hint = $('placeHint');
  if (!navigator.geolocation || !window.isSecureContext) {
    hint.textContent = 'Lokacija radi samo preko sigurne (https) veze. Dodirni mapu na mestu odakle krećeš.';
    return;
  }
  hint.textContent = 'Tražim lokaciju…';
  navigator.geolocation.getCurrentPosition(
    p => { hint.textContent = 'Možeš i da dodirneš mapu na drugom mestu.'; setHome([p.coords.latitude, p.coords.longitude]); },
    () => { hint.textContent = 'Lokacija nije dostupna. Dodirni mapu na mestu odakle krećeš.'; },
    { timeout: 10000, maximumAge: 60000 });
};
$('radius').oninput = e => { $('radiusOut').textContent = `${e.target.value} km`; };
$('radius').onchange = e => { state.radius = Number(e.target.value); save(); drawPlace(); refresh(); };

/* Shopping list */
function change(item, by) {
  item.qty += by;
  if (item.qty < 1) state.items = state.items.filter(x => x !== item);
  save(); refresh();
}

function genericNote(g) {
  const here = nearTables().map(t => quote({ members: g.p ?? g.members }, t, 'average')).filter(Boolean);
  if (!here.length) return state.home ? 'nema u blizini' : 'bilo koji brend';
  const low = Math.min(...nearTables().map(t => quote({ members: g.p ?? g.members }, t, 'cheapest')?.price ?? Infinity));
  return `od ${din(low)}, prosek ${din(here.reduce((s, q) => s + q.price, 0) / here.length)}`;
}

function drawList() {
  $('items').replaceChildren(...state.items.map(it => {
    const f = fullItem(it);
    const low = f && !f.members ? Math.min(...nearTables().map(t => t.get(f.product)?.now ?? Infinity)) : 0;
    const note = !f ? 'Ovaj proizvod više nije u cenovnicima.' : f.members ? `Bilo koji brend: ${genericNote(f)}`
      : low < Infinity ? `od ${din(low)}` : state.home ? 'nema u blizini' : '';
    const name = f?.name ?? it.name;
    return el('li', {}, el('div', {}, name, el('small', {}, note)),
      el('div', { className: 'qty' },
        el('button', { 'aria-label': `Manje: ${name}`, onclick: () => change(it, -1) }, '−'),
        el('output', {}, String(it.qty)),
        el('button', { 'aria-label': `Više: ${name}`, onclick: () => change(it, 1) }, '+')));
  }));
  $('empty').hidden = state.items.length > 0;
  $('listEnd').hidden = !state.items.length;
  $('count').textContent = state.items.length || '';
}
$('sample').onclick = () => { state.items = SAMPLE.map(([any, qty]) => ({ any, qty })); save(); refresh(); };
$('clear').onclick = () => { state.items = []; save(); refresh(); };
$('toPlans').onclick = () => show('plans');

/* Drop-down with the text box on top and the categories below */
let cat = 0, limit = 40, reach = () => 0;
function openPicker() {
  cat = 0; limit = 40; $('query').value = '';
  const t = nearTables();
  reach = i => t.reduce((n, x) => n + x.has(i), 0);
  $('picker').showModal(); drawOptions(); $('query').focus();
}
function toggle(match, item) {
  const old = state.items.find(match);
  if (old) old.qty++; else state.items.push({ ...item, qty: 1 });
  save(); drawOptions(true); drawList();
}
function drawOptions(keep) {
  const box = $('options'), q = $('query').value.trim(), at = box.scrollTop;
  $('backToCats').hidden = !cat;
  $('backToCats').textContent = cat ? `‹ ${catalog.categories[cat]}` : '';
  if (!q && !cat) {
    box.replaceChildren(el('h3', {}, 'Kategorije'), ...Object.entries(catalog.categories).map(([id, name]) =>
      el('button', { className: 'opt', onclick() { cat = Number(id); limit = 40; drawOptions(); } }, name, el('b', { 'aria-hidden': 'true' }, '›'))));
  } else {
    const found = find(index, q, cat, reach);
    const mark = it => it ? `${it.qty} na spisku` : 'Dodaj';
    const parts = [];
    if (found.generics.length) parts.push(el('h3', {}, 'Bilo koji brend'), ...found.generics.map(g => {
      const mine = x => x.any === g.id;
      return el('button', { className: 'opt any', onclick: () => toggle(mine, { any: g.id }) },
        el('span', {}, g.name, el('small', {}, genericNote(g))), el('b', {}, mark(state.items.find(mine))));
    }));
    if (found.products.length) parts.push(el('h3', {}, 'Određeni proizvod'), ...found.products.slice(0, limit).map(i => {
      const [name, , , key] = catalog.products[i], n = reach(i), mine = x => x.key === key, have = state.items.find(mine);
      const low = n ? Math.min(...nearTables().map(t => t.get(i)?.now ?? Infinity)) : 0;
      return el('button', { className: `opt${have ? ' in' : ''}${state.home && !n ? ' far' : ''}`, onclick: () => toggle(mine, { key, name }) },
        el('span', {}, name, el('small', {}, n ? `u ${count(n, 'lancu', 'lanca', 'lanaca')} u blizini` : state.home ? 'nema u blizini' : '')),
        el('b', {}, have ? mark(have) : n ? `od ${din(low)}` : 'Dodaj'));
    }));
    if (found.products.length > limit) parts.push(el('button', { className: 'quiet', onclick() { limit += 60; drawOptions(true); } }, 'Prikaži još'));
    if (!parts.length) parts.push(el('p', { className: 'hint' }, `Nema proizvoda za „${q}“. Probaj kraću reč.`));
    box.replaceChildren(...parts);
  }
  box.scrollTop = keep ? at : 0;
}
let typing;
$('query').oninput = () => { clearTimeout(typing); typing = setTimeout(() => { limit = 40; drawOptions(); }, 120); };
$('backToCats').onclick = () => { cat = 0; $('query').value = ''; drawOptions(); };
$('add').onclick = openPicker;
$('closePicker').onclick = () => $('picker').close();
$('picker').onclose = () => refresh();

/* Plans */
function drawPlans() {
  const out = $('result'), items = state.items.map(fullItem).filter(Boolean);
  const say = (text, tab, label) => {
    $('baskets').replaceChildren(); $('basketHint').textContent = '';
    out.replaceChildren(el('p', {}, text), el('button', { className: 'main', onclick: () => show(tab) }, label));
  };
  if (!state.home) return say('Prvo izaberi odakle krećeš.', 'place', 'Izaberi lokaciju');
  if (!items.length) return say('Spisak je prazan.', 'list', 'Dodaj proizvode');
  const inputs = { items, shops: nearby(), tables, home: state.home, settings: state.settings };
  const generic = items.some(i => i.members);
  const plans = { cheapest: planTrips({ ...inputs, basket: 'cheapest' }) };
  if (!plans.cheapest) return say('U ovom krugu nema prodavnica koje imaju proizvode sa spiska.', 'place', 'Povećaj krug');
  if (generic) plans.average = planTrips({ ...inputs, basket: 'average' });
  const basket = generic ? state.basket : 'cheapest';

  $('baskets').hidden = !generic;
  $('baskets').replaceChildren(...(generic ? [['cheapest', 'Najjeftiniji brendovi'], ['average', 'Prosečna cena']] : []).map(([id, name]) =>
    el('button', { role: 'radio', 'aria-checked': String(basket === id), onclick() { state.basket = id; save(); drawPlans(); } },
      name, el('span', { className: 'price' }, whole(plans[id].simplest.groceries), el('i', {}, 'din')))));
  $('basketHint').textContent = !generic ? '' : `Cena korpe u jednoj prodavnici. ${basket === 'cheapest'
    ? 'Za „bilo koji brend“ uzimamo najjeftiniji koji prodavnica ima.' : 'Za „bilo koji brend“ računamo prosek svih brendova u prodavnici.'}`;

  // The same trip can win more than one title.
  const cards = [];
  for (const [id, name] of [['simplest', 'Najjednostavnije: jedna prodavnica'], ['balanced', 'Najbolji odnos cene i vremena'], ['cheapest', 'Najjeftinije']]) {
    const trip = plans[basket][id], same = cards.find(c => c.trip === trip);
    if (same) same.names.push(name); else cards.push({ trip, names: [name] });
  }
  out.replaceChildren(...cards.map(c => card(c, plans[basket].simplest)));
}

function card({ trip, names }, one) {
  const saved = one.total - trip.total, longer = Math.round(trip.minutes - one.minutes);
  const versus = trip === one ? null : one.missing.length > trip.missing.length
    ? `Ima ${count(one.missing.length - trip.missing.length, 'proizvod', 'proizvoda', 'proizvoda')} više nego jedna prodavnica.`
    : `Štedi ${whole(saved)} din sa gorivom, a traje ${longer > 0 ? `${longer} min duže` : longer < 0 ? `${-longer} min kraće` : 'isto'}.`;
  return el('article', { className: 'plan' },
    el('h3', {}, names.map((n, i) => i ? n[0].toLowerCase() + n.slice(1) : n).join(', ')),
    el('span', { className: 'price' }, whole(trip.groceries), el('i', {}, 'din')),
    el('p', { className: 'facts' }, `+ ${whole(trip.fuel)} din gorivo, oko ${Math.round(trip.minutes)} min, ${trip.km.toLocaleString('sr-Latn-RS', { maximumFractionDigits: 1 })} km tamo i nazad`),
    versus && el('p', { className: 'versus' }, versus),
    trip.missing.length > 0 && el('p', { className: 'lack' }, `Nema: ${trip.missing.map(m => m.name).join(', ')}. Cena je bez toga.`),
    trip.stops.map((s, i) => stop(s, i)),
    el('div', { className: 'go' },
      el('a', { href: googleLink(state.home, trip.stops), target: '_blank', rel: 'noopener' }, 'Google mape'),
      el('a', { href: appleLink(state.home, trip.stops), target: '_blank', rel: 'noopener' }, 'Apple mape')));
}

function stop({ shop, lines }, i) {
  const list = listOf(shop.list), away = kmBetween(state.home, shop.at).toLocaleString('sr-Latn-RS', { maximumFractionDigits: 1 });
  const notes = [shop.address, `${away} km vazdušno`, shop.hours].filter(Boolean);
  if (list.estimated) notes.push('cena je procena, lanac ima tri cenovnika');
  if (daysOld(list.listed) > 7) notes.push(`cenovnik od ${date(list.listed)}`);
  return el('details', { className: 'stop' },
    el('summary', {}, el('span', { className: 'no' }, String(i + 1)),
      el('span', {}, el('b', {}, list.name), el('small', {}, notes.join(' · ')), el('u', {}, `Vidi ${count(lines.length, 'proizvod', 'proizvoda', 'proizvoda')}`)),
      el('b', {}, whole(lines.reduce((s, l) => s + l.total, 0)))),
    lines.map(({ item, quote: q, total }) => {
      const name = q.product !== undefined ? catalog.products[q.product][0] : item.name;
      const small = [`${item.qty} × ${din(q.price)}`];
      if (item.members) small.push(q.product !== undefined ? `za: ${item.name}` : `prosek, ${count(q.brands, 'proizvod', 'proizvoda', 'proizvoda')}`);
      return el('div', { className: 'line' },
        el('span', {}, name, el('small', {}, small.join(' · ')),
          q.until && el('small', { className: 'sale' }, `Akcija do ${date(q.until)} (redovno ${din(q.regular)})`)),
        el('span', {}, din(total)));
    }));
}

for (const id of ['fuelPerKm', 'hourValue', 'minutesPerStop']) {
  $(id).value = state.settings[id] ?? DEFAULTS[id];
  $(id).onchange = e => {
    const v = parseFloat(e.target.value);
    if (v >= 0) state.settings[id] = v; else delete state.settings[id];
    e.target.value = state.settings[id] ?? DEFAULTS[id];
    save(); drawPlans();
  };
}

/* Save as an app */
let ask = null;  // Chrome and Edge hand over their own install window
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
$('install').hidden = installed;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); ask = e; $('install').hidden = false; });
addEventListener('appinstalled', () => { ask = null; $('install').hidden = true; });
function installSteps() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return [
    'Dodirni dugme „Podeli“ (kvadrat sa strelicom nagore).',
    'Izaberi „Dodaj na početni ekran“ (Add to Home Screen).',
    'Ako te opcije nema, otvori ovu stranicu u Safariju.'];
  if (/Android/.test(ua)) return [
    'Otvori meni pregledača (tri tačke).',
    'Izaberi „Dodaj na početni ekran“ ili „Instaliraj aplikaciju“.',
    'Ako te opcije nema, otvori ovu stranicu u Chrome-u.'];
  return [
    'Chrome i Edge: klikni na ikonicu za instalaciju na desnom kraju polja za adresu.',
    'Safari na Mac-u: File, pa Add to Dock.',
    'U drugom pregledaču te opcije možda nema. Tada otvori ovu stranicu u Chrome-u ili Edge-u.'];
}
$('install').onclick = async () => {
  if (ask) {
    const e = ask;
    ask = null;  // the browser allows one use
    e.prompt();
    return;
  }
  $('installSteps').replaceChildren(...installSteps().map(s => el('li', {}, s)));
  $('installHelp').showModal();
};
$('closeInstall').onclick = () => $('installHelp').close();

/* Screens */
async function refresh() {
  try { await loadPrices(); } catch { $('stamp').textContent = 'Neke cene nisu učitane. Proveri internet i osveži stranicu.'; }
  drawList();
  if (state.tab === 'plans') drawPlans();
}
function show(tab) {
  state.tab = tab; save();
  for (const s of ['place', 'list', 'plans']) $(s).hidden = s !== tab;
  for (const b of document.querySelectorAll('nav button')) {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  }
  scrollTo(0, 0);
  if (tab === 'place') drawPlace();
  refresh();
}
for (const b of document.querySelectorAll('nav button')) b.onclick = () => show(b.dataset.tab);

async function start() {
  const json = async f => { const r = await fetch(f); if (!r.ok) throw new Error(f); return r.json(); };
  const [c, s] = await Promise.all([json('data/catalog.json'), json('data/shops.json')]);
  catalog = c;
  shops = s.map(([list, lat, lng, address, hours]) => ({ list, at: [lat, lng], address, hours }));
  index = makeIndex(catalog);
  byKey = new Map(catalog.products.map((p, i) => [p[3], i]));
  const old = daysOld(catalog.date);
  $('stamp').textContent = `Cene od ${date(catalog.date)}${old > 2 ? ` Stare su ${count(old, 'dan', 'dana', 'dana')}.` : ''}`;
  $('stamp').classList.toggle('old', old > 2);
  $('sourceDate').textContent = date(catalog.date);
  show(state.home ? state.tab : 'place');
  window.korpaReady = true;
}
start().catch(() => { $('stamp').textContent = 'Cene nisu učitane. Proveri internet i osveži stranicu.'; });
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
