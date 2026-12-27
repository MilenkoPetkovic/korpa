// Prices, baskets and trips. No screen code here, so it can be tested with node.

export const DEFAULTS = {
  fuelPerKm: 15,    // din; about 7 l per 100 km
  hourValue: 600,   // din a shopper's hour is worth
  minutesPerStop: 12,
  speedKmh: 25,     // town driving
  detour: 1.35,     // road distance compared with a straight line
};
const MAX_STOPS = 3;       // Google Maps opens at most three stops on a phone
const SHOPS_PER_LIST = 4;  // nearest shops of a chain considered

export function kmBetween([a, b], [c, d]) {
  const r = Math.PI / 180;
  const h = Math.sin((c - a) * r / 2) ** 2 +
    Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

// rows: [product, regular, promo?, last promo day?] -> Map(product -> {now, regular, until})
export function priceTable(rows, today) {
  return new Map(rows.map(([i, regular, promo, until]) =>
    [i, promo && until >= today ? { now: promo, regular, until } : { now: regular, regular }]));
}

// What one piece of an item costs in one price list; null when it is not sold there.
// basket "cheapest" takes the cheapest brand of a generic product, "average" the mean of all brands.
export function quote(item, table, basket) {
  if (item.product !== undefined) {
    const p = table.get(item.product);
    return p ? { price: p.now, product: item.product, ...p } : null;
  }
  let sum = 0, n = 0, best = null;
  for (const i of item.members) {
    const p = table.get(i);
    if (!p) continue;
    sum += p.now; n++;
    if (!best || p.now < best.now) best = { product: i, ...p };
  }
  if (!n) return null;
  return basket === 'average' ? { price: sum / n, brands: n } : { price: best.now, brands: n, ...best };
}

function* combinations(list, size, from = 0, picked = []) {
  if (picked.length === size) { yield picked; return; }
  for (let i = from; i < list.length; i++) yield* combinations(list, size, i + 1, [...picked, list[i]]);
}

function permutations(a) {
  return a.length < 2 ? [a] : a.flatMap((x, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p]));
}

// Shortest round trip that visits one shop of each list.
function bestRoute(home, lists, near) {
  let best = null;
  const walk = (order, k, at, km, shops) => {
    if (best && km >= best.km) return;
    if (k === order.length) {
      km += kmBetween(at, home);
      if (!best || km < best.km) best = { km, shops };
      return;
    }
    for (const s of near.get(order[k])) walk(order, k + 1, s.at, km + kmBetween(at, s.at), [...shops, s]);
  };
  for (const order of permutations(lists)) walk(order, 0, home, 0, []);
  return best;
}

// items: [{key, qty, product} | {key, qty, members}], shops: [{list, at:[lat,lng], ...}] already in range
// tables: Map(list -> priceTable). Returns {cheapest, simplest, balanced} or null.
export function planTrips({ items, shops, tables, home, basket, settings = {} }) {
  const set = { ...DEFAULTS, ...settings };
  const near = new Map();
  for (const s of [...shops].sort((a, b) => kmBetween(home, a.at) - kmBetween(home, b.at))) {
    if (!tables.has(s.list)) continue;
    if (!near.has(s.list)) near.set(s.list, []);
    if (near.get(s.list).length < SHOPS_PER_LIST) near.get(s.list).push(s);
  }
  const quotes = new Map([...near.keys()].map(l => [l, items.map(it => quote(it, tables.get(l), basket))]));
  const lists = [...near.keys()].filter(l => quotes.get(l).some(Boolean));
  if (!lists.length || !items.length) return null;

  const trips = [];
  for (let size = 1; size <= Math.min(MAX_STOPS, lists.length); size++) {
    for (const combo of combinations(lists, size)) {
      const lines = new Map(combo.map(l => [l, []]));
      const missing = [];
      let groceries = 0;
      items.forEach((item, i) => {
        let from = null, q = null;
        for (const l of combo) {
          const c = quotes.get(l)[i];
          if (c && (!q || c.price < q.price)) { q = c; from = l; }
        }
        if (!q) { missing.push(item); return; }
        groceries += q.price * item.qty;
        lines.get(from).push({ item, quote: q, total: q.price * item.qty });
      });
      if ([...lines.values()].some(v => !v.length)) continue;  // a stop with nothing to buy
      const route = bestRoute(home, combo, near);
      const km = route.km * set.detour;
      const minutes = km / set.speedKmh * 60 + size * set.minutesPerStop;
      const fuel = km * set.fuelPerKm;
      trips.push({
        groceries, fuel, km, minutes, missing,
        total: groceries + fuel,
        withTime: groceries + fuel + minutes / 60 * set.hourValue,
        stops: route.shops.map(shop => ({ shop, lines: lines.get(shop.list) })),
      });
    }
  }
  // Never call a trip cheap because it leaves something out: fewest missing items comes first.
  const pick = (from, score) => from.reduce((a, b) =>
    (a.missing.length - b.missing.length || score(a) - score(b) || a.stops.length - b.stops.length || a.km - b.km) <= 0 ? a : b);
  return {
    simplest: pick(trips.filter(t => t.stops.length === 1), t => t.total),
    balanced: pick(trips, t => t.withTime),
    cheapest: pick(trips, t => t.total),
  };
}

const point = p => p.map(x => x.toFixed(5)).join(',');

export function googleLink(home, stops) {
  return 'https://www.google.com/maps/dir/?api=1&travelmode=driving' +
    `&origin=${encodeURIComponent(point(home))}&destination=${encodeURIComponent(point(home))}` +
    `&waypoints=${encodeURIComponent(stops.map(s => point(s.shop.at)).join('|'))}`;
}

export function appleLink(home, stops) {
  return `https://maps.apple.com/directions?mode=driving&source=${encodeURIComponent(point(home))}` +
    stops.map(s => `&waypoint=${encodeURIComponent(point(s.shop.at))}`).join('') +
    `&destination=${encodeURIComponent(point(home))}`;
}
