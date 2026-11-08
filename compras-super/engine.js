/*
 * Motor de aprendizaje de "Compras Super".
 * Lógica pura (sin DOM) para poder testearla con Node.
 *
 * Qué aprende con el uso:
 *  - Cada cuánto comprás cada producto (intervalo ponderado por recencia).
 *  - Cuánto llevás habitualmente (mediana de cantidades).
 *  - Qué precio tiene en cada súper (último precio, más barato, alertas de suba).
 *  - En qué categoría va cada producto (a partir de tus correcciones).
 *  - Qué productos comprás juntos (co-ocurrencia entre compras).
 *  - Cuándo una sugerencia no te sirvió (la descartás → ajusta el intervalo).
 */
(function (root) {
  'use strict';

  const DAY = 86400000;
  const SCHEMA_VERSION = 1;

  const CATEGORIES = [
    'Frutas y verduras', 'Carnes y pescados', 'Lácteos y huevos', 'Panadería',
    'Almacén', 'Bebidas', 'Congelados', 'Fiambrería', 'Limpieza',
    'Higiene y perfumería', 'Bebés', 'Mascotas', 'Otros',
  ];

  // Diccionario base: punto de partida. Lo que el usuario corrige pesa más.
  const BUILTIN_KEYWORDS = {
    'Frutas y verduras': ['manzana', 'banana', 'naranja', 'mandarina', 'limon', 'pera', 'uva', 'frutilla', 'tomate', 'lechuga', 'papa', 'batata', 'cebolla', 'ajo', 'zanahoria', 'zapallo', 'zapallito', 'morron', 'pimiento', 'palta', 'espinaca', 'acelga', 'brocoli', 'pepino', 'berenjena', 'choclo', 'rucula', 'kiwi', 'durazno', 'anana', 'verdura', 'fruta'],
    'Carnes y pescados': ['carne', 'pollo', 'milanesa', 'picada', 'asado', 'bife', 'nalga', 'cuadril', 'vacio', 'chorizo', 'morcilla', 'cerdo', 'bondiola', 'pescado', 'merluza', 'salmon', 'atun', 'hamburguesa', 'suprema', 'pechuga', 'osobuco'],
    'Lácteos y huevos': ['leche', 'yogur', 'yogurt', 'queso', 'manteca', 'crema', 'ricota', 'huevo', 'huevos', 'dulce de leche', 'postre', 'flan', 'mozzarella', 'muzzarella'],
    'Panadería': ['pan', 'lactal', 'facturas', 'medialuna', 'galleta', 'tostada', 'grisines', 'budin', 'prepizza', 'tapa', 'tapas'],
    'Almacén': ['arroz', 'fideo', 'fideos', 'harina', 'azucar', 'aceite', 'sal', 'yerba', 'cafe', 'te', 'mate cocido', 'galletitas', 'mermelada', 'cacao', 'lenteja', 'garbanzo', 'poroto', 'pure', 'salsa', 'mayonesa', 'ketchup', 'mostaza', 'vinagre', 'conserva', 'polenta', 'avena', 'cereal', 'edulcorante', 'caldo', 'especia', 'oregano', 'pimienta', 'arvejas', 'choclo lata', 'atun lata', 'snack', 'papas fritas', 'mani'],
    'Bebidas': ['agua', 'gaseosa', 'coca', 'sprite', 'fanta', 'cerveza', 'vino', 'jugo', 'soda', 'fernet', 'aperitivo', 'energizante', 'isotonica'],
    'Congelados': ['congelado', 'congelada', 'helado', 'hielo', 'nuggets', 'papas congeladas', 'vegetales congelados', 'pizza congelada'],
    'Fiambrería': ['jamon', 'salame', 'mortadela', 'fiambre', 'salchicha', 'panceta', 'paleta'],
    'Limpieza': ['detergente', 'lavandina', 'jabon en polvo', 'jabon liquido ropa', 'suavizante', 'limpiador', 'desengrasante', 'esponja', 'trapo', 'rejilla', 'bolsa residuo', 'bolsas residuos', 'papel cocina', 'rollo cocina', 'servilleta', 'insecticida', 'lustramuebles', 'escoba', 'quitamanchas', 'cif', 'blem', 'ayudin', 'skip', 'ariel', 'magistral'],
    'Higiene y perfumería': ['shampoo', 'champu', 'acondicionador', 'jabon', 'pasta dental', 'dentifrico', 'cepillo dientes', 'desodorante', 'papel higienico', 'toallitas', 'toallas femeninas', 'tampones', 'algodon', 'hisopos', 'afeitar', 'maquinita', 'crema corporal', 'protector solar', 'perfume', 'colgate'],
    'Bebés': ['pañal', 'panal', 'panales', 'toallitas humedas', 'leche infantil', 'mamadera', 'chupete'],
    'Mascotas': ['alimento perro', 'alimento gato', 'piedras sanitarias', 'balanceado', 'perro', 'gato', 'dog', 'cat'],
  };

  // ---------- utilidades ----------

  function normalize(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function words(s) {
    return normalize(s).split(' ').filter((w) => w.length >= 3 && !/^\d+$/.test(w));
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function median(arr) {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function dayStart(t) {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  // "1.234,50" | "1234.50" | "1,5" | "$ 2.300" → número
  function parseNumber(str) {
    if (str == null) return null;
    let s = String(str).replace(/[^\d.,-]/g, '');
    if (!s) return null;
    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');
    if (lastDot >= 0 && lastComma >= 0) {
      const dec = lastDot > lastComma ? '.' : ',';
      const thou = dec === '.' ? ',' : '.';
      s = s.split(thou).join('').replace(dec, '.');
    } else if (lastComma >= 0 || lastDot >= 0) {
      const sep = lastComma >= 0 ? ',' : '.';
      const parts = s.split(sep);
      const tail = parts[parts.length - 1];
      if (parts.length > 2 || tail.length === 3) s = parts.join(''); // separador de miles
      else s = parts.join('.');
    }
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : null;
  }

  // ---------- estado ----------

  function createState() {
    return {
      version: SCHEMA_VERSION,
      items: {},        // id → producto con historial
      list: [],         // lista actual
      trips: [],        // compras registradas
      pairs: {},        // "idA|idB" → veces comprados juntos
      wordCats: {},     // palabra → { categoría: peso } aprendido
      stores: defaultStores(),
      currentStore: 'carrefour',
      settings: { suggestThreshold: 0.85 },
    };
  }

  function defaultStores() {
    // Plantillas de búsqueda editables desde Ajustes. {q} = término buscado.
    return [
      { id: 'carrefour', name: 'Carrefour', searchUrl: 'https://www.carrefour.com.ar/{q}?_q={q}&map=ft' },
      { id: 'jumbo', name: 'Jumbo', searchUrl: 'https://www.jumbo.com.ar/{q}?_q={q}&map=ft' },
      { id: 'disco', name: 'Disco', searchUrl: 'https://www.disco.com.ar/{q}?_q={q}&map=ft' },
      { id: 'dia', name: 'Día', searchUrl: 'https://diaonline.supermercadosdia.com.ar/{q}?_q={q}&map=ft' },
      { id: 'coto', name: 'Coto', searchUrl: 'https://www.google.com/search?q=site%3Acotodigital3.com.ar+{q}' },
    ];
  }

  function migrate(raw) {
    const base = createState();
    if (!raw || typeof raw !== 'object') return base;
    const st = Object.assign(base, raw);
    st.settings = Object.assign(createState().settings, raw.settings || {});
    if (!Array.isArray(st.stores) || !st.stores.length) st.stores = defaultStores();
    st.version = SCHEMA_VERSION;
    return st;
  }

  // ---------- productos ----------

  function findItem(state, name) {
    const n = normalize(name);
    if (!n) return null;
    for (const id in state.items) {
      const it = state.items[id];
      if (it.key === n || (it.aliases || []).includes(n)) return it;
    }
    return null;
  }

  function getOrCreateItem(state, name, opts = {}) {
    const existing = findItem(state, name);
    if (existing) return existing;
    const clean = String(name).trim().replace(/\s+/g, ' ');
    const it = {
      id: uid(),
      name: clean.charAt(0).toUpperCase() + clean.slice(1),
      key: normalize(clean),
      aliases: [],
      category: opts.category || inferCategory(state, clean),
      unit: opts.unit || 'u',
      purchases: [],      // { t, qty, price (unitario), store }
      intervalAdj: 1,     // multiplicador aprendido por feedback
      snoozeUntil: 0,
      dismissals: 0,
      createdAt: Date.now(),
    };
    state.items[it.id] = it;
    return it;
  }

  function renameItem(state, itemId, newName) {
    const it = state.items[itemId];
    if (!it) return;
    const n = normalize(newName);
    if (!n || n === it.key) return;
    if (!it.aliases.includes(it.key)) it.aliases.push(it.key); // recordamos el nombre viejo
    it.name = String(newName).trim();
    it.key = n;
  }

  function mergeItems(state, keepId, dropId) {
    const keep = state.items[keepId];
    const drop = state.items[dropId];
    if (!keep || !drop || keepId === dropId) return;
    keep.purchases = [...keep.purchases, ...drop.purchases].sort((a, b) => a.t - b.t);
    keep.aliases = [...new Set([...keep.aliases, drop.key, ...drop.aliases])];
    for (const li of state.list) if (li.itemId === dropId) li.itemId = keepId;
    for (const k of Object.keys(state.pairs)) {
      const [a, b] = k.split('|');
      if (a === dropId || b === dropId) {
        const na = a === dropId ? keepId : a;
        const nb = b === dropId ? keepId : b;
        const c = state.pairs[k];
        delete state.pairs[k];
        if (na !== nb) state.pairs[pairKey(na, nb)] = (state.pairs[pairKey(na, nb)] || 0) + c;
      }
    }
    delete state.items[dropId];
  }

  function deleteItem(state, itemId) {
    delete state.items[itemId];
    state.list = state.list.filter((l) => l.itemId !== itemId);
    for (const k of Object.keys(state.pairs)) if (k.split('|').includes(itemId)) delete state.pairs[k];
  }

  // ---------- categorías ----------

  function inferCategory(state, name) {
    const known = findItem(state, name);
    if (known) return known.category;
    const n = normalize(name);
    const scores = {};
    const ws = n.split(' ').filter(Boolean);
    for (const w of words(name)) {
      const learned = state.wordCats[w];
      if (learned) for (const c in learned) scores[c] = (scores[c] || 0) + 3 * learned[c];
    }
    for (const cat in BUILTIN_KEYWORDS) {
      for (const kw of BUILTIN_KEYWORDS[cat]) {
        const nk = normalize(kw);
        const hit = nk.includes(' ') ? n.includes(nk) : ws.includes(nk) || ws.includes(nk + 's') || ws.some((w) => w === nk.replace(/s$/, ''));
        // En español el sustantivo principal suele ir primero ("salsa de tomate" → almacén).
        const first = ws[0] === nk || ws[0] === nk + 's' || ws[0] === nk.replace(/s$/, '') || n.startsWith(nk + ' ');
        if (hit) scores[cat] = (scores[cat] || 0) + (nk.includes(' ') ? 2 : 1) + (first ? 0.5 : 0);
      }
    }
    let best = 'Otros';
    let bestScore = 0;
    for (const c in scores) if (scores[c] > bestScore) { best = c; bestScore = scores[c]; }
    return best;
  }

  function setCategory(state, itemId, category) {
    const it = state.items[itemId];
    if (!it) return;
    it.category = category;
    for (const w of words(it.name)) {
      state.wordCats[w] = state.wordCats[w] || {};
      state.wordCats[w][category] = (state.wordCats[w][category] || 0) + 1;
    }
  }

  // ---------- autocompletado ----------

  function completions(state, query, limit = 6) {
    const q = normalize(query);
    if (!q) return [];
    const qWords = q.split(' ');
    const now = Date.now();
    const out = [];
    for (const id in state.items) {
      const it = state.items[id];
      const keys = [it.key, ...(it.aliases || [])];
      let match = 0;
      for (const k of keys) {
        if (k.startsWith(q)) match = Math.max(match, 3);
        else if (k.split(' ').some((w) => w.startsWith(q))) match = Math.max(match, 2);
        else if (qWords.every((qw) => k.includes(qw))) match = Math.max(match, 1);
      }
      if (!match) continue;
      const freq = it.purchases.length;
      const last = it.purchases.length ? it.purchases[it.purchases.length - 1].t : it.createdAt;
      const recency = Math.exp(-(now - last) / (60 * DAY));
      out.push({ item: it, score: match * 10 + Math.log1p(freq) * 3 + recency * 2 });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit).map((o) => o.item);
  }

  // ---------- lista ----------

  function typicalQty(item) {
    const q = median(item.purchases.slice(-8).map((p) => p.qty).filter((x) => x > 0));
    return q || 1;
  }

  function addToList(state, name, opts = {}) {
    const it = getOrCreateItem(state, name, opts);
    const existing = state.list.find((l) => l.itemId === it.id);
    if (existing) {
      if (opts.qty) existing.qty = opts.qty;
      return existing;
    }
    const entry = {
      itemId: it.id,
      qty: opts.qty || typicalQty(it),
      checked: false,
      price: null,
      source: opts.source || 'manual', // manual | prediccion | combo | pedido
      addedAt: Date.now(),
    };
    state.list.push(entry);
    it.snoozeUntil = 0;
    return entry;
  }

  function removeFromList(state, itemId) {
    state.list = state.list.filter((l) => l.itemId !== itemId);
  }

  // ---------- predicción de reposición ----------

  // Fechas de compra (una por día) en orden.
  function purchaseDays(item) {
    const days = [...new Set(item.purchases.map((p) => dayStart(p.t)))];
    return days.sort((a, b) => a - b);
  }

  function intervalStats(item) {
    const days = purchaseDays(item);
    if (days.length < 2) return null;
    const gaps = [];
    for (let i = 1; i < days.length; i++) gaps.push((days[i] - days[i - 1]) / DAY);
    const recent = gaps.slice(-10);
    // Promedio ponderado: los intervalos más recientes pesan más (los hábitos cambian).
    let wSum = 0;
    let acc = 0;
    recent.forEach((g, i) => {
      const w = Math.pow(1.5, i);
      wSum += w;
      acc += w * g;
    });
    const mean = acc / wSum;
    const avg = recent.reduce((a, b) => a + b, 0) / recent.length;
    const sd = Math.sqrt(recent.reduce((a, g) => a + (g - avg) ** 2, 0) / recent.length);
    const cv = avg > 0 ? sd / avg : 1;
    const interval = Math.max(1, mean * (item.intervalAdj || 1));
    const confidence = Math.min(1, recent.length / 4) * Math.max(0.2, 1 - Math.min(cv, 1) * 0.8);
    return { interval, gaps: recent.length, confidence, last: days[days.length - 1] };
  }

  function predictions(state, now = Date.now()) {
    const inList = new Set(state.list.map((l) => l.itemId));
    const threshold = state.settings.suggestThreshold || 0.85;
    const out = [];
    for (const id in state.items) {
      const it = state.items[id];
      if (inList.has(id)) continue;
      if (it.snoozeUntil && it.snoozeUntil > now) continue;
      const st = intervalStats(it);
      if (!st) continue;
      const since = (now - st.last) / DAY;
      const ratio = since / st.interval;
      if (ratio < threshold) continue;
      out.push({
        item: it,
        daysSince: Math.round(since),
        interval: Math.round(st.interval),
        ratio,
        confidence: st.confidence,
        qty: typicalQty(it),
        score: Math.min(ratio, 3) * (0.5 + st.confidence),
      });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  // El usuario dice "no ahora": no lo necesitaba → el intervalo real es más largo.
  function dismissSuggestion(state, itemId, now = Date.now()) {
    const it = state.items[itemId];
    if (!it) return;
    const st = intervalStats(it);
    const interval = st ? st.interval : 7;
    it.dismissals = (it.dismissals || 0) + 1;
    it.intervalAdj = Math.min(3, (it.intervalAdj || 1) * 1.12);
    it.snoozeUntil = now + Math.max(2, interval * 0.35) * DAY;
  }

  // ---------- combos (comprados juntos) ----------

  function pairKey(a, b) {
    return a < b ? a + '|' + b : b + '|' + a;
  }

  function comboSuggestions(state, limit = 5) {
    const inList = state.list.map((l) => l.itemId);
    if (!inList.length) return [];
    const inSet = new Set(inList);
    const scores = {};
    for (const k in state.pairs) {
      const c = state.pairs[k];
      if (c < 2) continue;
      const [a, b] = k.split('|');
      for (const [x, y] of [[a, b], [b, a]]) {
        if (!inSet.has(x) || inSet.has(y) || !state.items[y] || !state.items[x]) continue;
        const support = c / Math.max(1, purchaseDays(state.items[x]).length);
        if (support < 0.5) continue;
        if (!scores[y] || scores[y].support < support) scores[y] = { support, withId: x };
      }
    }
    return Object.entries(scores)
      .sort((a, b) => b[1].support - a[1].support)
      .slice(0, limit)
      .map(([id, s]) => ({ item: state.items[id], with: state.items[s.withId], support: s.support }));
  }

  // ---------- precios ----------

  function priceInfo(state, item) {
    const priced = item.purchases.filter((p) => p.price > 0);
    if (!priced.length) return null;
    const last = priced[priced.length - 1];
    const byStore = {};
    for (const p of priced) if (p.store) byStore[p.store] = p; // queda el último por súper
    let cheapest = null;
    for (const s in byStore) if (!cheapest || byStore[s].price < cheapest.price) cheapest = byStore[s];
    const prev = priced.slice(-6, -1).map((p) => p.price);
    const ref = median(prev);
    const change = ref ? (last.price - ref) / ref : 0;
    return { last, cheapest, byStore, change };
  }

  function estimatePrice(state, item, storeId) {
    const info = priceInfo(state, item);
    if (!info) return null;
    if (storeId && info.byStore[storeId]) return info.byStore[storeId].price;
    return info.last.price;
  }

  function estimateTotal(state, storeId) {
    let total = 0;
    let missing = 0;
    for (const l of state.list) {
      const it = state.items[l.itemId];
      if (!it) continue;
      const p = l.price != null ? l.price : estimatePrice(state, it, storeId);
      if (p == null) missing++;
      else total += p * (l.qty || 1);
    }
    return { total, missing };
  }

  // ---------- registrar compra ----------

  // entries: [{ name | itemId, qty, price (unitario) }]
  function recordTrip(state, entries, { t = Date.now(), store = state.currentStore, source = 'lista' } = {}) {
    const ids = [];
    let total = 0;
    for (const e of entries) {
      const it = e.itemId ? state.items[e.itemId] : getOrCreateItem(state, e.name);
      if (!it) continue;
      const qty = e.qty > 0 ? e.qty : 1;
      const price = e.price > 0 ? e.price : null;
      it.purchases.push({ t, qty, price, store });
      it.purchases.sort((a, b) => a.t - b.t);
      it.snoozeUntil = 0;
      // Se compró tras una sugerencia o se lo agregó a mano: el ajuste vuelve suavemente a 1.
      it.intervalAdj = (it.intervalAdj || 1) * 0.85 + 0.15;
      if (price) total += price * qty;
      if (!ids.includes(it.id)) ids.push(it.id);
    }
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const k = pairKey(ids[i], ids[j]);
        state.pairs[k] = (state.pairs[k] || 0) + 1;
      }
    }
    const trip = { id: uid(), t, store, source, items: ids.length, total };
    state.trips.push(trip);
    state.trips.sort((a, b) => a.t - b.t);
    return trip;
  }

  // Termina la compra de la lista: registra los tildados (o todos si no hay ninguno tildado).
  function checkout(state, opts = {}) {
    const checked = state.list.filter((l) => l.checked);
    const bought = checked.length ? checked : state.list;
    if (!bought.length) return null;
    const trip = recordTrip(state, bought.map((l) => ({ itemId: l.itemId, qty: l.qty, price: l.price })), opts);
    const boughtIds = new Set(bought.map((l) => l.itemId));
    state.list = state.list.filter((l) => !boughtIds.has(l.itemId));
    return trip;
  }

  // ---------- importar pedido / ticket pegado ----------

  const SKIP_LINE = /\b(sub ?total|total|envio|descuento|ahorro|iva|propina|costo de servicio|medio de pago|tarjeta|efectivo|pedido|orden|fecha|cantidad|precio|producto)\b/;

  function parseReceipt(text) {
    const out = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
      let line = raw.replace(/\t/g, ' ').trim();
      if (!line || !/[a-záéíóúñ]{2,}/i.test(line)) continue;
      if (SKIP_LINE.test(normalize(line)) && !/\d+\s*(x|u|un)\b/i.test(line)) continue;

      let price = null;
      const priceMatch = line.match(/\$\s*([\d.,]+)\s*$/) || line.match(/\s(\d{1,3}(?:[.,]\d{3})*[.,]\d{2}|\d+[.,]\d{2})\s*$/);
      if (priceMatch) {
        price = parseNumber(priceMatch[1]);
        line = line.slice(0, priceMatch.index).trim();
      }
      // Quitar precio unitario intermedio tipo "$ 1.200 c/u"
      line = line.replace(/\$\s*[\d.,]+\s*(c\/u|c\/\s?u|cada uno)?/gi, ' ').trim();

      let qty = 1;
      const lead = line.match(/^(\d+(?:[.,]\d+)?)\s*(x|u|un|unid\.?|unidades|uds?\.?)?\s+(?=\D)/i);
      const trail = line.match(/\s+x\s*(\d+(?:[.,]\d+)?)\s*$/i);
      if (lead) {
        qty = parseNumber(lead[1]) || 1;
        line = line.slice(lead[0].length);
      } else if (trail) {
        qty = parseNumber(trail[1]) || 1;
        line = line.slice(0, trail.index);
      }
      const name = line.replace(/^[-*•·\s]+/, '').replace(/[-–:|\s]+$/, '').replace(/\s+/g, ' ').trim();
      if (!name || name.length < 2) continue;
      out.push({ name, qty, price: price && qty ? +(price / qty).toFixed(2) : null, lineTotal: price });
    }
    return out;
  }

  // ---------- exportar ----------

  function listAsText(state) {
    const groups = groupList(state);
    const lines = [];
    for (const [cat, entries] of groups) {
      lines.push(`*${cat}*`);
      for (const l of entries) {
        const it = state.items[l.itemId];
        lines.push(`- ${l.qty !== 1 ? l.qty + ' x ' : ''}${it.name}`);
      }
    }
    return lines.join('\n');
  }

  function groupList(state) {
    const groups = new Map();
    const order = (c) => { const i = CATEGORIES.indexOf(c); return i < 0 ? 99 : i; };
    const sorted = [...state.list]
      .filter((l) => state.items[l.itemId])
      .sort((a, b) => {
        const ca = state.items[a.itemId].category;
        const cb = state.items[b.itemId].category;
        return order(ca) - order(cb) || state.items[a.itemId].name.localeCompare(state.items[b.itemId].name);
      });
    for (const l of sorted) {
      const c = state.items[l.itemId].category;
      if (!groups.has(c)) groups.set(c, []);
      groups.get(c).push(l);
    }
    return groups;
  }

  function searchUrl(store, item) {
    if (!store || !store.searchUrl) return null;
    return store.searchUrl.split('{q}').join(encodeURIComponent(item.name));
  }

  const api = {
    DAY, CATEGORIES, createState, migrate, normalize, parseNumber,
    findItem, getOrCreateItem, renameItem, mergeItems, deleteItem,
    inferCategory, setCategory, completions,
    addToList, removeFromList, typicalQty,
    intervalStats, predictions, dismissSuggestion,
    comboSuggestions, priceInfo, estimatePrice, estimateTotal,
    recordTrip, checkout, parseReceipt, listAsText, groupList, searchUrl,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof self !== 'undefined' ? self : this);
