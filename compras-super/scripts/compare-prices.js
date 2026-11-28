#!/usr/bin/env node
/*
 * Compara los precios de una lista en varios súper con tienda VTEX
 * (Vea, ModoMarket, Carrefour y la mayoría de los súper argentinos online).
 *
 * Uso:   node compare-prices.js pedido.json > resultado.json
 * pedido.json:
 *   { "items": [ { "id": "abc", "name": "Fideos", "qty": 2, "unit": "u",
 *                  "queries": ["fideos terrabusi coditos x500g"] } ],
 *     "stores": [ { "id": "vea", "name": "Vea", "base": "https://www.vea.com.ar" } ] }  // opcional
 *
 * Para cada producto busca primero lo que compraste antes (queries, del más reciente
 * al más viejo) para comparar el mismo artículo; si no lo encuentra, busca por el
 * nombre genérico y toma el resultado más parecido.
 * Sin dependencias: Node 18+ (fetch nativo).
 */
'use strict';

const fs = require('fs');

const DEFAULT_STORES = [
  // cart: la web acepta /checkout/cart/add?sku=… para armar el carrito (Vea no: su web nueva lo ignora).
  { id: 'vea', name: 'Vea', base: 'https://www.vea.com.ar', cart: false },
  { id: 'modomarket', name: 'ModoMarket', base: 'https://www.modomarket.com', cart: true },
  // cartSplit: la web mezcla las cantidades si en un mismo link van cantidades distintas → un link por cantidad.
  { id: 'carrefour', name: 'Carrefour', base: 'https://www.carrefour.com.ar', cart: true, cartSplit: true },
];

const NOISE = new Set(['con', 'sin', 'para', 'por', 'del', 'las', 'los', 'sabor', 'gr', 'grs', 'kg', 'ml', 'lt', 'lts', 'cc', 'un', 'unid', 'de', 'la', 'el', 'en', 'original', 'clasico', 'clasica', 'botella', 'doypack', 'repuesto', 'pack', 'granel', 'fresca', 'fresco', 'mate', 'x', 'sobre', 'sobres', 'sob', 'uni', 'unidades', 'tubo', 'pote', 'bolsa', 'brik', 'lata']);

function normalize(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9., ]/g, ' ').replace(/\s+/g, ' ').trim();
}
// Lleva cada sinónimo a una forma común ("saborizador" y "sabor en polvo" → "caldo_en_polvo";
// "albaca" → "albahaca") para reconocer el mismo producto aunque cada súper lo nombre distinto.
function canonical(text) {
  let n = ' ' + normalize(text).replace(/[.,]/g, ' ').replace(/\s+/g, ' ') + ' ';
  for (const g of SYNONYM_GROUPS) {
    const token = ' ' + g[0].replace(/ /g, '_') + ' ';
    for (const term of [...g].sort((a, b) => b.length - a.length)) n = n.split(' ' + term + ' ').join(token);
  }
  return n.trim();
}
// Singular y plural cuentan igual ("hamburguesas" = "hamburguesa").
const singular = (w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
function sigWords(s) {
  return canonical(s).split(' ').filter((w) => w.length >= 3 && !/\d/.test(w) && !NOISE.has(w)).map(singular);
}
// Tamaños: "500 g", "x500g", "2,25 lt", "1 kg" → "500g", "2.25l", "1000g"
function sizes(s) {
  const out = new Set();
  const re = /(\d+(?:[.,]\d+)?)\s*(kg|k|gr|grs|g|ml|cc|lts|lt|l|mts|mt|m|metros)\b/g;
  let m;
  const n = normalize(s);
  while ((m = re.exec(n))) {
    let v = parseFloat(m[1].replace(',', '.'));
    let u = m[2];
    if (u === 'kg' || u === 'k') { v *= 1000; u = 'g'; }
    if (u === 'gr' || u === 'grs') u = 'g';
    if (u === 'lt' || u === 'lts' || u === 'l') { v *= 1000; u = 'ml'; }
    if (u === 'cc') u = 'ml';
    if (u === 'mts' || u === 'mt' || u === 'metros') u = 'm';
    out.add(Math.round(v) + u);
  }
  return out;
}
// Variantes que cambian el producto: si aparecen en el resultado pero no en lo buscado, no es lo mismo.
const VARIANTS = ['cero', 'zero', 'sin alcohol', 's alcohol', '0 0', 'sin gluten', 'light', 'diet', 'descremada', 'descremado', 'deslactosada', 'sin azucar', 'sin sal', 'sin tacc', 'mini', 'infantil', 'repuesto', 'recarga'];
function variantPenalty(query, productName) {
  const q = ' ' + normalize(query) + ' ';
  const p = ' ' + normalize(productName) + ' ';
  return VARIANTS.some((v) => p.includes(' ' + v + ' ') && !q.includes(' ' + v + ' ')) ? 0.6 : 0;
}
// Unidades por envase: "x 3 un", "multipack x3", "x4 uni", "4x30 mt" (rollos) → 3, 3, 4, 4
function packCount(s) {
  const n = normalize(s).replace(/,/g, '.');
  if (/six\s*pack/.test(n)) return 6;
  const m = n.match(/multipack\s*x?\s*(\d+)/) || n.match(/\bpack\s*x?\s*(\d+)/) || n.match(/\bx\s*(\d+)\s*(?:un|u|uni|unid|unidades|sob|sobre|sobres|sobrecitos)\b/) ||
    n.match(/\b(\d+)\s*(?:un|uni|unid|unidades|sob|sobres)\b/) || n.match(/\b(\d+)\s*x\s*\d+\s*(?:mt|mts|m|g|gr|grs|ml|cc)\b/) ||
    // "x3 50 paños": x seguido de un número que no es un tamaño (x 500 g, x 2.25 lt)
    n.match(/\bx\s*(\d+)\b(?![.,]\d)(?!\s*(?:k|kg|g|gr|grs|ml|cc|l|lt|lts|mt|mts|m|metros)\b)/);
  const v = m ? parseInt(m[1], 10) : 1;
  return v > 0 && v <= 48 ? v : 1;
}
// Mismo producto, distintos nombres según el súper (igual que en engine.js).
const SYNONYM_GROUPS = [
  ['caldo en polvo', 'sabor en polvo', 'saborizador en polvo', 'saborizador', 'mix de sabor'],
  ['caldo en cubos', 'caldo cubos'],
  ['molida', 'picada'],
  ['pure de tomate', 'pulpa de tomate', 'tomate triturado', 'pure tomate', 'pulpa tomate'],
  ['pasta dental', 'crema dental'],
  ['rollo de cocina', 'papel de cocina', 'rollos de cocina'],
  ['lavandina', 'cloro'],
  ['jabon en polvo', 'jabon para ropa'],
  ['queso untable', 'queso crema', 'queso blanco'],
  ['jabon', 'jabon de tocador', 'jabon en barra', 'jabon tocador'],
  ['lacteado', 'lactal', 'lacteo'],
  ['desodorante', 'antitranspirante'],
  ['albahaca', 'albaca'],
  ['manteca', 'mantequilla'],
  ['preservativos', 'preservativo'],
  ['salchichas', 'panchos'],
];
// Variantes de búsqueda reemplazando cada sinónimo que aparezca (máx. 4 para no saturar las webs).
function expand(query) {
  const n = normalize(query).replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
  const out = [n];
  for (const g of SYNONYM_GROUPS) {
    for (const term of g) {
      if (!(' ' + n + ' ').includes(' ' + term + ' ')) continue;
      for (const other of g) if (other !== term) out.push((' ' + n + ' ').replace(' ' + term + ' ', ' ' + other + ' ').trim());
    }
  }
  return [...new Set(out)].slice(0, 4);
}

// Cuánto de lo buscado aparece en el producto (0..1), solo palabras.
function wordCoverage(query, productName) {
  const q = new Set(sigWords(query));
  const p = new Set(sigWords(productName));
  if (!q.size || !p.size) return 0;
  let hit = 0;
  for (const w of q) if (p.has(w)) hit++;
  return hit / q.size;
}
// ¿Es el mismo artículo? Todas las palabras (o todas menos una si el nombre es largo), sin ser otra variante.
function sameProduct(query, productName) {
  const n = new Set(sigWords(query)).size;
  const need = n >= 5 ? (n - 1) / n : 1;
  const qs = sizes(query);
  const ps = sizes(productName);
  const sizeOk = !qs.size || !ps.size || [...qs].some((x) => ps.has(x));
  return sizeOk && wordCoverage(query, productName) >= need - 1e-9 && !variantPenalty(query, productName);
}
function similarity(query, productName) {
  let score = wordCoverage(query, productName);
  const qs = sizes(query);
  const ps = sizes(productName);
  if (qs.size && ps.size) score += [...qs].some((x) => ps.has(x)) ? 0.25 : -0.25;
  if (packCount(query) !== packCount(productName)) score -= 0.3;
  return score - variantPenalty(query, productName);
}

async function getJSON(url, tries = 2) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'compras-super/1.0' }, signal: AbortSignal.timeout(15000) });
      if (r.ok || r.status === 206) return await r.json();
    } catch (e) { /* reintenta */ }
    await new Promise((res) => setTimeout(res, 400 * (i + 1)));
  }
  return null;
}

// Traduce los textos de promo de la web a algo aplicable.
// "PROMO-2do al 70% Max 8 unidades ..." → {kind:'second', pct:70}; "4x2" → {kind:'nxm', n:4, m:2};
// "Tarjeta Carrefour 15%" → {kind:'card', pct:15} (no se aplica: depende de cómo pagues).
function parsePromo(text) {
  const t = String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  let m;
  const card = /tarjeta|banco|cuenta|mercado ?pago|modo|visa|master|naranja|santander|galicia|bbva|macro|nacion|cencopay/.test(t);
  if ((m = t.match(/2d[oa]\s*(?:unidad\s*)?al\s*(\d+)\s*%/))) return { kind: 'second', pct: +m[1], label: `2da al ${m[1]}%`, card };
  if ((m = t.match(/\b(\d)\s*x\s*(\d)\b/)) && +m[1] > +m[2]) return { kind: 'nxm', n: +m[1], m: +m[2], label: `${m[1]}x${m[2]}`, card };
  if ((m = t.match(/(\d+)\s*%/))) return { kind: 'pct', pct: +m[1], label: `${m[1]}%${card ? ' con tarjeta' : ''}`, card };
  return null;
}
// Subtotal aplicando promos por cantidad que no dependen del medio de pago.
function applyPromos(unitPrice, qty, promos) {
  let best = { subtotal: unitPrice * qty, applied: null };
  for (const p of promos || []) {
    if (p.card) continue;
    let sub = null;
    if (p.kind === 'second' && qty >= 2) {
      const pairs = Math.floor(qty / 2);
      sub = unitPrice * (qty - pairs) + unitPrice * pairs * (1 - p.pct / 100);
    } else if (p.kind === 'nxm' && qty >= p.n) {
      const groups = Math.floor(qty / p.n);
      sub = unitPrice * (groups * p.m + (qty - groups * p.n));
    } else if (p.kind === 'pct') {
      sub = unitPrice * qty * (1 - p.pct / 100);
    }
    if (sub != null && sub < best.subtotal) best = { subtotal: sub, applied: p.label };
  }
  return best;
}

function offerOf(p) {
  for (const it of p.items || []) {
    for (const s of it.sellers || []) {
      const o = s.commertialOffer || {};
      const byKg = it.measurementUnit === 'kg';
      // Los productos por kg dependen de la sucursal: la web informa el precio aunque no confirme stock.
      if (o.Price > 0 && (o.AvailableQuantity > 0 || byKg)) {
        const teasers = [...(o.Teasers || []), ...(o.PromotionTeasers || [])]
          .map((t) => t.Name || t.name).filter(Boolean);
        const sc = (String(s.addToCartLink || '').match(/[?&]sc=(\d+)/) || [])[1] || '1';
        return {
          price: o.Price,
          listPrice: o.ListPrice > o.Price && o.ListPrice < o.Price * 3 ? o.ListPrice : null,
          byKg,
          // Para armar el carrito: código del producto, vendedor, canal de venta y tamaño de cada unidad
          // (en productos por kg, 1 unidad del carrito = unitMultiplier kg).
          sku: String(it.itemId), seller: String(s.sellerId || '1'), sc, mult: it.unitMultiplier > 0 ? it.unitMultiplier : 1,
          promos: [...new Set(teasers)].map(parsePromo).filter(Boolean),
        };
      }
    }
  }
  return null;
}

async function search(store, query) {
  const url = `${store.base}/api/catalog_system/pub/products/search?ft=${encodeURIComponent(query)}&_from=0&_to=9`;
  const data = await getJSON(url);
  if (!Array.isArray(data)) return [];
  return data.map((p) => ({ name: p.productName, link: p.link, offer: offerOf(p) })).filter((p) => p.offer);
}

// Costo de cubrir lo que necesitás con ese envase (sin promos): 4 jabones con packs de 3 = 2 packs.
function costFor(item, ref, r) {
  if (item.unit === 'kg') return r.offer.price * item.qty;
  const want = item.qty * packCount(ref);
  return Math.ceil(want / packCount(r.name)) * r.offer.price;
}
function modeSize(list) {
  const count = new Map();
  for (const r of list) for (const sz of sizes(r.name)) count.set(sz, (count.get(sz) || 0) + 1);
  let best = null;
  for (const [sz, c] of count) if (!best || c > best[1]) best = [sz, c];
  return best ? best[0] : null;
}

// Busca el producto en un súper. Devuelve el mejor candidato o null.
async function findInStore(store, item) {
  item = { ...item, name: String(item.name || '').replace(/\s*\([^)]*\)/g, '').trim() };
  const specific = (item.queries || []).filter(Boolean).slice(0, 3);
  // 1) Lo mismo que ya compraste (cualquiera de las versiones): el más barato de esos.
  const same = [];
  for (const q of specific) {
    for (const query of expand(q)) {
      const hits = (await search(store, query)).filter((r) => sameProduct(q, r.name));
      if (hits.length) { for (const h of hits) same.push({ ...h, query: q }); break; }
    }
  }
  if (same.length) {
    const best = same.sort((a, b) => costFor(item, a.query, a) - costFor(item, b.query, b))[0];
    return { ...best, score: similarity(best.query, best.name), match: 'mismo producto' };
  }
  // 2) Si no está: el más barato de ese tipo de producto, del tamaño que solés comprar
  //    (o del tamaño más común, para no comparar contra una cajita de 200 ml).
  const ref = specific[0] || item.name;
  const refSizes = sizes(ref);
  for (const name of expand(item.name)) {
    const res = await search(store, name);
    const words = [...new Set(sigWords(name))];
    const phrase = ' ' + normalize(name).replace(/[.,]/g, ' ').replace(/\s+/g, ' ') + ' ';
    let pool = res.filter((r) => {
      const pn = ' ' + normalize(r.name).replace(/[.,]/g, ' ').replace(/\s+/g, ' ') + ' ';
      const pw = new Set(sigWords(r.name));
      // La frase tal cual ("sabor en polvo"), o todas las palabras importantes si son al menos dos
      // (con una sola, "polvo" traería jugo, cacao y leche en polvo).
      const sizeMatch = refSizes.size > 0 && [...sizes(r.name)].some((x) => refSizes.has(x));
      const ok = pn.includes(phrase) || ((words.length >= 2 || sizeMatch) && words.length > 0 && words.every((w) => pw.has(w)));
      return ok && !variantPenalty(ref, r.name) && (item.unit !== 'kg' || r.offer.byKg);
    });
    // Si lo comprás en packs (4 sobres), preferir envases iguales antes que unidades sueltas o frascos.
    const refPack = packCount(ref);
    if (refPack > 1) {
      const samePack = pool.filter((r) => packCount(r.name) === refPack);
      if (samePack.length) pool = samePack;
    }
    const target = refSizes.size ? refSizes : new Set([modeSize(pool)].filter(Boolean));
    if (target.size) {
      const sized = pool.filter((r) => [...sizes(r.name)].some((x) => target.has(x)));
      // Si sabés el tamaño que comprás, no comparar contra otro tamaño (papas de 40 g contra 140 g).
      if (sized.length || refSizes.size) pool = sized;
    }
    if (!pool.length) continue;
    const best = pool.sort((a, b) => costFor(item, ref, a) - costFor(item, ref, b))[0];
    return { ...best, score: similarity(name, best.name), match: specific.length ? 'parecido' : 'genérico', query: ref };
  }
  return null;
}

async function pool(tasks, limit) {
  const out = new Array(tasks.length);
  let next = 0;
  async function worker() { while (next < tasks.length) { const i = next++; out[i] = await tasks[i](); } }
  await Promise.all(Array.from({ length: limit }, worker));
  return out;
}

async function compare(request) {
  const stores = request.stores && request.stores.length ? request.stores : DEFAULT_STORES;
  const items = request.items || [];
  const tasks = [];
  for (const store of stores) for (const item of items) tasks.push(async () => [store.id, item.id, await findInStore(store, item)]);
  const found = await pool(tasks, 6);

  const result = { at: new Date().toISOString(), stores: {}, items: {} };
  for (const s of stores) result.stores[s.id] = { id: s.id, name: s.name, base: s.base, cart: s.cart !== false, cartSplit: !!s.cartSplit, total: 0, found: 0, missing: [] };
  for (const it of items) result.items[it.id] = { name: it.name, qty: it.qty || 1, unit: it.unit || 'u', prices: {} };
  for (const [sid, iid, hit] of found) {
    const item = result.items[iid];
    const st = result.stores[sid];
    if (!hit) { st.missing.push(item.name); continue; }
    // Cuántos envases hay que comprar: si lo de siempre era de a 1 y acá viene en pack de 3, se ajusta.
    const want = item.unit === 'kg' ? item.qty : item.qty * packCount(hit.query);
    const per = item.unit === 'kg' ? 1 : packCount(hit.name);
    const qty = item.unit === 'kg' ? item.qty : Math.max(1, Math.ceil(want / per));
    const { subtotal: raw, applied } = applyPromos(hit.offer.price, qty, hit.offer.promos);
    const subtotal = Math.round(raw * 100) / 100;
    const cartQty = item.unit === 'kg' && hit.offer.byKg ? Math.max(1, Math.round(item.qty / hit.offer.mult)) : qty;
    item.prices[sid] = {
      product: hit.name, link: hit.link, price: hit.offer.price, buyQty: qty, subtotal,
      sku: hit.offer.sku, seller: hit.offer.seller, sc: hit.offer.sc, cartQty,
      listPrice: hit.offer.listPrice, promoApplied: applied,
      promos: hit.offer.promos.map((p) => p.label), match: hit.match, byKg: hit.offer.byKg,
    };
    st.total = Math.round((st.total + subtotal) * 100) / 100;
    st.found++;
  }
  // Total "comprando cada cosa donde está más barata" (solo productos encontrados en algún lado)
  let mixed = 0;
  for (const it of Object.values(result.items)) {
    const ps = Object.entries(it.prices);
    if (!ps.length) continue;
    const [bestStore, best] = ps.sort((a, b) => a[1].subtotal - b[1].subtotal)[0];
    it.cheapest = bestStore;
    mixed += best.subtotal;
  }
  result.mixedTotal = Math.round(mixed * 100) / 100;
  // Comparación justa: solo productos encontrados en TODOS los súper
  const common = Object.values(result.items).filter((it) => stores.every((s) => it.prices[s.id]));
  result.commonCount = common.length;
  for (const s of stores) result.stores[s.id].commonTotal = Math.round(common.reduce((a, it) => a + it.prices[s.id].subtotal, 0) * 100) / 100;
  return result;
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('Uso: node compare-prices.js pedido.json > resultado.json'); process.exit(1); }
  compare(JSON.parse(fs.readFileSync(file, 'utf8')))
    .then((r) => process.stdout.write(JSON.stringify(r, null, 1)))
    .catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { compare, sameProduct, similarity, sizes, sigWords, packCount, parsePromo, applyPromos };
