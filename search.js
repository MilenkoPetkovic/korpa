// Finds products from what a shopper types. textnorm.py has the same spelling rules.
const CYRILLIC = {};
'абвгдђежзијклљмнњопрстћуфхцчџш'.split('').forEach((c, i) => {
  CYRILLIC[c] = 'a b v g d đ e ž z i j k l lj m n nj o p r s t ć u f h c č dž š'.split(' ')[i];
});
const PLAIN = { š: 's', č: 'c', ć: 'c', ž: 'z', đ: 'dj' };

export function normalize(text) {
  return text.toLowerCase().replace(/[а-џ]/g, c => CYRILLIC[c] ?? c)
    .replace(/[ščćžđ]/g, c => PLAIN[c]).trim().replace(/\s+/g, ' ');
}

export function makeIndex(catalog) {
  return {
    generics: catalog.generics.map(g => ({ g, text: ` ${normalize(`${g.name} ${g.also}`)}` })),
    products: catalog.products.map(([name, cat, chains], i) => ({ i, cat, chains, text: ` ${normalize(name)}` })),
  };
}

// Every word typed must start a word in the name. Generic products always come first.
// reach(i) says in how many nearby price lists product i is sold.
export function find(index, query, cat, reach = () => 0) {
  const words = normalize(query).split(' ').filter(Boolean).map(w => ` ${w}`);
  const hit = x => words.every(w => x.text.includes(w));
  const generics = index.generics.filter(x => (!cat || x.g.cat === cat) && hit(x))
    .sort((a, b) => words.length ? b.text.startsWith(words[0]) - a.text.startsWith(words[0]) : 0)
    .map(x => x.g);
  const products = index.products.filter(x => (!cat || x.cat === cat) && hit(x))
    .map(x => ({ x, near: reach(x.i), first: words.length && x.text.startsWith(words[0]) ? 1 : 0 }))
    .sort((a, b) => (b.near > 0) - (a.near > 0) || b.first - a.first || b.near - a.near || b.x.chains - a.x.chains)
    .map(p => p.x.i);
  return { generics, products };
}
