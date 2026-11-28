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
      currentStore: 'vea',
      settings: { suggestThreshold: 0.85 },
      reviewHidden: {}, // productos que descartaste del repaso hasta la próxima compra
      appliedImports: {}, // compras que te cargó Claude y ya se sumaron a este dispositivo
    };
  }

  function defaultStores() {
    // Plantillas de búsqueda editables desde Ajustes. {q} = término buscado.
    return [
      { id: 'vea', name: 'Vea', searchUrl: 'https://www.vea.com.ar/{q}?_q={q}&map=ft' },
      { id: 'modomarket', name: 'ModoMarket', searchUrl: 'https://www.modomarket.com/{q}?_q={q}&map=ft' },
      { id: 'carrefour', name: 'Carrefour', searchUrl: 'https://www.carrefour.com.ar/{q}?_q={q}&map=ft' },
    ];
  }

  function migrate(raw) {
    const base = createState();
    if (!raw || typeof raw !== 'object') return base;
    const st = Object.assign(base, raw);
    st.settings = Object.assign(createState().settings, raw.settings || {});
    if (!Array.isArray(st.stores) || !st.stores.length) st.stores = defaultStores();
    if (!st.reviewHidden || typeof st.reviewHidden !== 'object') st.reviewHidden = {};
    if (!st.appliedImports || typeof st.appliedImports !== 'object') st.appliedImports = {};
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

  // opts.raw = false: es una descripción tuya, no un nombre de producto del súper (no se usa para buscar en las webs).
  function addAlias(state, itemId, name, opts = {}) {
    const it = state.items[itemId];
    const n = normalize(name);
    if (!it || !n) return;
    // Nombre original (con puntos y comas: "2.25 Lt") para buscarlo tal cual en las webs.
    if (opts.raw !== false) it.raw = (it.raw || []).filter((r) => normalize(r) !== n).concat(String(name).trim()).slice(-6);
    else it.raw = it.raw || []; // así el comparador no usa los alias (que incluyen descripciones) como búsqueda
    if (n === it.key || it.aliases.includes(n)) return;
    it.aliases.push(n);
  }

  // Palabras que no ayudan a reconocer un producto.
  const NOISE = new Set(['con', 'sin', 'para', 'por', 'del', 'las', 'los', 'sabor', 'gr', 'grs', 'kg', 'ml', 'lt', 'lts', 'cc', 'un', 'unid', 'x', 'de', 'la', 'el', 'en', 'original', 'clasico', 'clasica', 'botella', 'doypack', 'repuesto', 'pack', 'granel', 'fresca', 'fresco', 'sobre', 'sobres', 'sob', 'uni', 'unidades']);
  // Palabras que identifican el producto, con los sinónimos llevados a una forma común
  // ("saborizador" = "sabor en polvo", "crema dental" = "pasta dental") y en singular.
  function sigWords(s) {
    let n = ' ' + normalize(s) + ' ';
    for (const g of SYNONYM_GROUPS) {
      const token = ' ' + g[0].replace(/ /g, '_') + ' ';
      for (const term of [...g].sort((a, b) => b.length - a.length)) n = n.split(' ' + term + ' ').join(token);
    }
    return n.trim().split(' ')
      .filter((w) => w.length >= 3 && !/\d/.test(w) && !NOISE.has(w))
      .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
  }

  // Candidatos de productos conocidos para un nombre nuevo (ej. de un pedido).
  // score 1 = todas las palabras del producto aparecen en el nombre nuevo.
  function bestMatches(state, name, limit = 3) {
    const exact = findItem(state, name);
    if (exact) return [{ item: exact, score: 1, exact: true }];
    const words = new Set(sigWords(name));
    if (!words.size) return [];
    const out = [];
    for (const id in state.items) {
      const it = state.items[id];
      let best = 0;
      for (const k of [it.name, ...it.aliases]) {
        const kw = [...new Set(sigWords(k))];
        if (!kw.length) continue;
        const hit = kw.filter((w) => words.has(w)).length;
        const coverage = hit / kw.length;
        const jaccard = hit / (kw.length + words.size - hit);
        best = Math.max(best, k === it.name ? coverage : jaccard);
      }
      if (best >= 0.5) out.push({ item: it, score: best });
    }
    return out.sort((a, b) => b.score - a.score || b.item.purchases.length - a.item.purchases.length).slice(0, limit);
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

  // Mismo producto, distintos nombres según el súper o la costumbre. Cada grupo son formas de decir lo mismo.
  const SYNONYM_GROUPS = [
    ['caldo en polvo', 'sabor en polvo', 'saborizador en polvo', 'saborizador', 'mix de sabor', 'sobres de sabor', 'caldito en polvo'],
    ['caldo en cubos', 'cubito', 'cubitos', 'caldo cubo'],
    ['carne molida', 'carne picada'],
    ['pure de tomate', 'pulpa de tomate', 'tomate triturado', 'pure tomate', 'pulpa tomate'],
    ['pasta dental', 'crema dental', 'dentifrico'],
    ['rollo de cocina', 'papel de cocina', 'toalla de cocina', 'rollos de cocina'],
    ['lavandina', 'cloro', 'agua lavandina'],
    ['jabon en polvo', 'jabon para ropa', 'detergente para ropa'],
    ['queso untable', 'queso crema', 'queso blanco'],
    ['pan lactal', 'pan lacteado', 'pan de mesa lacteado', 'pan de mesa'],
    ['papel higienico', 'papel toilette'],
    ['desodorante', 'antitranspirante'],
    ['preservativo', 'preservativos', 'condon', 'profilactico'],
    ['albahaca', 'albaca'],
    ['manteca', 'mantequilla'],
    ['palta', 'aguacate'],
    ['frutilla', 'fresa'],
    ['durazno', 'melocoton'],
    ['choclo', 'maiz'],
    ['anana', 'pina'],
    ['arveja', 'arvejas', 'guisante'],
    ['poroto', 'porotos', 'frijol'],
    ['zapallito', 'calabacin'],
    ['detergente', 'lavavajillas'],
    ['suavizante', 'acondicionador para ropa'],
    ['gaseosa', 'bebida cola'],
    ['fideos', 'pasta seca'],
    ['servilletas', 'servilleta de papel'],
    ['salchichas', 'panchos'],
    ['pan de pancho', 'pan para pancho'],
    ['repasador', 'trapo de cocina'],
  ].map((g) => g.map(normalize));

  // Variantes de búsqueda: el texto tal cual y reemplazando cada sinónimo que aparezca.
  function expandTerms(text) {
    const n = normalize(text);
    if (!n) return [];
    const out = new Set([n]);
    for (const g of SYNONYM_GROUPS) {
      for (const term of g) {
        if (!(' ' + n + ' ').includes(' ' + term + ' ')) continue;
        for (const other of g) if (other !== term) out.add((' ' + n + ' ').replace(' ' + term + ' ', ' ' + other + ' ').trim());
      }
    }
    return [...out];
  }
  // Otros nombres con que se lo puede encontrar (sin el texto original).
  function otherNames(text) {
    return expandTerms(text).slice(1);
  }

  const stem = (w) => w.replace(/(es|s)$/, '');
  // Busca en tus productos por nombre, por cómo vino en tus pedidos y por sinónimos.
  // Devuelve [{ item, via }] donde via es el nombre con que coincidió si no fue el principal.
  function searchCatalog(state, query, limit = 6) {
    const variants = expandTerms(query);
    if (!variants.length) return [];
    const now = Date.now();
    const out = [];
    for (const id in state.items) {
      const it = state.items[id];
      const keys = [it.key, ...(it.aliases || [])];
      let match = 0;
      let via = null;
      for (const q of variants) {
        const qWords = q.split(' ');
        const qSig = qWords.filter((w) => w.length >= 3).map(stem);
        for (const k of keys) {
          const kWords = k.split(' ');
          let m = 0;
          if (k.startsWith(q)) m = 3;
          else if (kWords.some((w) => w.startsWith(q))) m = 2.5;
          else if (qWords.every((qw) => k.includes(qw))) m = 2;
          else if (qSig.length >= 2) {
            // Coincidencia parcial: la mayoría de las palabras importantes (plural/singular da igual).
            const kStem = new Set(kWords.map(stem));
            const hit = qSig.filter((w) => kStem.has(w)).length;
            if (hit >= Math.ceil(qSig.length * 0.66)) m = 1;
          }
          if (q !== variants[0]) m *= 0.9; // un poco menos que el texto tal cual
          if (m > match) { match = m; via = k === it.key ? null : k; }
        }
      }
      if (!match) continue;
      const freq = it.purchases.length;
      const last = it.purchases.length ? it.purchases[it.purchases.length - 1].t : it.createdAt;
      const recency = Math.exp(-(now - last) / (60 * DAY));
      out.push({ item: it, via, score: match * 10 + Math.log1p(freq) * 3 + recency * 2 });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  function completions(state, query, limit = 6) {
    return searchCatalog(state, query, limit).map((o) => o.item);
  }

  // ---------- lista ----------

  function typicalQty(item) {
    const qs = item.purchases.slice(-8).map((p) => p.qty).filter((x) => x > 0);
    const q = median(qs);
    if (!q) return 1;
    // Lo que se compra por unidad se redondea; lo que va por kg conserva decimales.
    return qs.every(Number.isInteger) ? Math.max(1, Math.round(q)) : +q.toFixed(2);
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
    // Dos compras separadas por meses no dicen "lo compro cada 300 días": seguramente hubo compras
    // sin registrar. Sin más datos, no se inventa un ritmo (igual aparece en "Lo que compraste antes").
    if (gaps.length === 1 && gaps[0] > 120) return null;
    // Huecos desproporcionados (más del triple de lo habitual) suelen ser compras que no se registraron
    // (ej. compraste en el súper físico sin anotarlo): no cuentan para el intervalo.
    let clean = gaps;
    if (gaps.length >= 2) {
      const sorted = [...gaps].sort((a, b) => a - b);
      const ref = median(sorted.slice(0, -1));
      clean = gaps.filter((g) => g <= ref * 3);
      if (!clean.length) clean = [sorted[0]];
    }
    const recent = clean.slice(-10);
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
    return { interval, gaps: recent.length, skipped: gaps.length - clean.length, confidence, last: days[days.length - 1] };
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
        // Si pasó más del triple del intervalo, probablemente lo compraste sin registrarlo:
        // se muestra aparte como "lo que solías comprar" en vez de "te falta".
        stale: ratio > 3,
        score: (ratio > 3 ? 0.3 : Math.min(ratio, 3)) * (0.5 + st.confidence) + Math.log1p(it.purchases.length) * 0.1,
      });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  // Todo lo que compraste antes y no está en la lista, para sumarlo con un toque o descartarlo.
  // Primero lo que según tu ritmo ya debería tocar, después lo que más comprás.
  function reviewItems(state, now = Date.now(), exclude = new Set()) {
    const inList = new Set(state.list.map((l) => l.itemId));
    const hidden = state.reviewHidden || {};
    const out = [];
    for (const id in state.items) {
      const it = state.items[id];
      if (!it.purchases.length || inList.has(id) || hidden[id] || exclude.has(id)) continue;
      const st = intervalStats(it);
      const last = it.purchases[it.purchases.length - 1].t;
      const days = Math.round((now - last) / DAY);
      const ratio = st ? days / st.interval : 0;
      const due = ratio >= 0.7 ? Math.min(ratio, 3) : 0;
      out.push({ item: it, days, interval: st ? Math.round(st.interval) : null, qty: typicalQty(it),
        score: due * 2 + Math.log1p(it.purchases.length) });
    }
    return out.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
  }

  function hideFromReview(state, itemId) {
    state.reviewHidden = state.reviewHidden || {};
    state.reviewHidden[itemId] = true;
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

  // entries: [{ name | itemId, qty, price (unitario), alias? }]
  // alias: nombre tal como vino en el pedido; se recuerda para reconocerlo la próxima vez.
  // ref: identificador del pedido para no cargarlo dos veces.
  function recordTrip(state, entries, { t = Date.now(), store = state.currentStore, source = 'lista', ref = null } = {}) {
    if (ref && state.trips.some((tr) => tr.ref === ref)) return { duplicate: true, ref };
    // Agrupa líneas que son el mismo producto (ej. dos marcas de fideos en un pedido).
    const agg = new Map();
    for (const e of entries) {
      const it = e.itemId ? state.items[e.itemId] : getOrCreateItem(state, e.name);
      if (!it) continue;
      if (e.alias) addAlias(state, it.id, e.alias);
      const qty = e.qty > 0 ? e.qty : 1;
      const price = e.price > 0 ? e.price : null;
      const a = agg.get(it.id) || { it, qty: 0, spent: 0, pricedQty: 0 };
      a.qty += qty;
      if (price) { a.spent += price * qty; a.pricedQty += qty; }
      agg.set(it.id, a);
    }
    const ids = [];
    let total = 0;
    for (const { it, qty, spent, pricedQty } of agg.values()) {
      const price = pricedQty ? +(spent / pricedQty).toFixed(2) : null;
      it.purchases.push({ t, qty: +qty.toFixed(3), price, store });
      it.purchases.sort((a, b) => a.t - b.t);
      it.snoozeUntil = 0;
      // Se compró tras una sugerencia o se lo agregó a mano: el ajuste vuelve suavemente a 1.
      it.intervalAdj = (it.intervalAdj || 1) * 0.85 + 0.15;
      total += spent;
      ids.push(it.id);
    }
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const k = pairKey(ids[i], ids[j]);
        state.pairs[k] = (state.pairs[k] || 0) + 1;
      }
    }
    const trip = { id: uid(), t, store, source, ref, items: ids.length, total };
    state.reviewHidden = {};
    state.trips.push(trip);
    state.trips.sort((a, b) => a.t - b.t);
    return trip;
  }

  // Una compra cargada desde afuera (por ejemplo, Claude a partir de una foto del ticket):
  // { id, ref, store, date, items: [{ name, alias, qty, price }] }, price = unitario pagado.
  // Cada línea se asocia a un producto que ya tenés (por nombre, por cómo vino o por sinónimos);
  // si no hay ninguno, se crea con el nombre genérico y el original queda como alias.
  function resolveItem(state, name, alias) {
    const direct = findItem(state, name) || (alias && findItem(state, alias));
    if (direct) return direct;
    for (const n of [alias, name].filter(Boolean)) {
      const m = bestMatches(state, n, 1)[0];
      if (m && m.score >= 0.99) return m.item;
    }
    return getOrCreateItem(state, name);
  }
  function applyImport(state, imp) {
    if (!imp || !Array.isArray(imp.items) || !imp.items.length) return null;
    if (imp.id && state.appliedImports && state.appliedImports[imp.id]) return { duplicate: true, ref: imp.ref };
    const t = imp.date ? Date.parse(imp.date) : Date.now();
    const entries = imp.items.filter((x) => x && x.name).map((x) => {
      const it = resolveItem(state, String(x.name), x.alias ? String(x.alias) : null);
      return { itemId: it.id, alias: x.alias ? String(x.alias) : undefined, qty: +x.qty || 1, price: +x.price || null };
    });
    const trip = recordTrip(state, entries, { t: isNaN(t) ? Date.now() : t, store: imp.store || state.currentStore, source: imp.source || 'importado', ref: imp.ref || imp.id || null });
    state.appliedImports = state.appliedImports || {};
    if (imp.id) state.appliedImports[imp.id] = Date.now();
    return trip;
  }

  // Los productos de la última compra registrada que no están en la lista.
  function lastTripItems(state) {
    let lastT = 0;
    for (const id in state.items) for (const p of state.items[id].purchases) if (p.t > lastT) lastT = p.t;
    if (!lastT) return [];
    const inList = new Set(state.list.map((l) => l.itemId));
    return Object.values(state.items).filter((it) => !inList.has(it.id) && it.purchases.some((p) => p.t === lastT));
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

  const SKIP_LINE = /\b(sub ?total|total|envio|descuentos?|ahorro|iva|propina|costo de servicio|medio de pago|forma de pago|pago|tarjeta|efectivo|pedido|orden|fecha|cantidad|precio|productos?|resumen|entrega)\b/;
  const QTY_CELL = /^\d+(?:[.,]\d+)?\s*(kg|un\.?|u|unid\.?|unidades)?$/i;

  // Saca la marca repetida en mayúsculas al final ("Yerba Playadito 1 Kg PLAYADITO") y restos de formato.
  function cleanName(name) {
    let s = String(name).replace(/-{3,}/g, ' ').replace(/[|*•·]/g, ' ').replace(/\s+/g, ' ').trim();
    const toks = s.split(' ');
    let end = toks.length;
    while (end > 2 && /^[A-ZÁÉÍÓÚÑÜ0-9&´'!.\-]+$/.test(toks[end - 1]) && /[A-ZÁÉÍÓÚÑÜ]{2,}|^&$/.test(toks[end - 1])) end--;
    return toks.slice(0, end).join(' ').replace(/^[-\s]+|[\s&\-–:]+$/g, '');
  }

  // Fila de tabla: "| | Producto | $ 1.950,00 | 2 | $ 3900,00 |" o "| | Pollo | $ 10999 x kg | 1.0kg | $ 10999,00 |"
  function parseTableRow(line) {
    if (!line.includes('|')) return null;
    const cells = line.split('|').map((c) => c.trim()).filter(Boolean);
    if (cells.length < 3) return null;
    const nameIdx = cells.findIndex((c) => /[a-záéíóúñ]{3,}/i.test(c) && !/\$/.test(c));
    if (nameIdx < 0) return null;
    const rest = cells.slice(nameIdx + 1);
    const money = rest.filter((c) => /\$/.test(c));
    const qtyCell = rest.find((c) => QTY_CELL.test(c));
    if (!money.length || !qtyCell) return null;
    const qty = parseNumber(qtyCell) || 1;
    const unitPrice = parseNumber(money[0].replace(/x\s*kg.*$/i, ''));
    const lineTotal = money.length > 1 ? parseNumber(money[money.length - 1]) : unitPrice * qty;
    return { name: cells[nameIdx], qty, price: unitPrice, lineTotal };
  }

  // Línea tipo ModoMarket / VTEX: "Coca Cola X 2.25 Lt 2 un. ARS$ 3.699,00" (precio unitario)
  const UNIT_LINE = /^(.*?[a-záéíóúñ].*?)\s+(\d+(?:[.,]\d+)?)\s*(un|unid)\.?\s+(?:ARS)?\s*\$\s*([\d.,]+)/i;

  function parseGenericLine(line) {
    let price = null;
    const priceMatch = line.match(/\$\s*([\d.,]+)\s*$/) || line.match(/\s(\d{1,3}(?:[.,]\d{3})*[.,]\d{2}|\d+[.,]\d{2})\s*$/);
    if (priceMatch) {
      price = parseNumber(priceMatch[1]);
      line = line.slice(0, priceMatch.index).trim();
    }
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
    return { name: line, qty, price: price && qty ? +(price / qty).toFixed(2) : null, lineTotal: price };
  }

  function parseReceipt(text) {
    const out = [];
    let structured = false;
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.replace(/\t/g, ' | ').replace(/\s+/g, ' ').trim();
      if (!line || !/[a-záéíóúñ]{2,}/i.test(line)) continue;
      if (/\$\s*-\s*\d|-\s*\$\s*\d/.test(line)) continue; // descuentos
      const flat = line.replace(/\|/g, ' ').replace(/-{3,}/g, ' ').replace(/\s+/g, ' ').trim();
      let r = parseTableRow(line);
      if (!r) {
        const m = flat.match(UNIT_LINE);
        if (m) r = { name: m[1], qty: parseNumber(m[2]) || 1, price: parseNumber(m[4]), lineTotal: null };
      }
      if (r) structured = true;
      if (!r) {
        if (SKIP_LINE.test(normalize(flat))) continue;
        r = parseGenericLine(flat);
      }
      const name = cleanName(r.name);
      if (!name || name.length < 2) continue;
      if (r.lineTotal == null && r.price != null) r.lineTotal = +(r.price * r.qty).toFixed(2);
      out.push({ name, qty: r.qty, price: r.price, lineTotal: r.lineTotal });
    }
    // Si es un mail con formato de pedido (tabla o "N un. $"), las líneas sin precio son textos sueltos del mail.
    return structured ? out.filter((r) => r.price != null) : out;
  }

  // Fecha de entrega, súper y número de pedido, si aparecen en el texto.
  function parseOrderMeta(text, stores = []) {
    const t = String(text || '');
    let date = null;
    const m = t.match(/(?:d[ií]a elegido|agendado para|fecha de entrega|entrega)[^0-9]{0,40}(\d{1,2})\/(\d{1,2})\/(\d{2,4})/i) ||
      t.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
    if (m) {
      let y = +m[3];
      if (y < 100) y += 2000;
      const d = new Date(y, +m[2] - 1, +m[1], 12);
      if (!isNaN(d)) date = d.getTime();
    }
    const n = normalize(t.slice(0, 4000));
    const store = stores.find((s) => {
      const sn = normalize(s.name);
      return sn && new RegExp('\\b' + sn.replace(/ /g, '\\s?') + '\\b').test(n);
    });
    const refM = t.match(/(?:pedido|compra|orden)\s*(?:n[º°o]\.?|#)\s*:?\s*#?([a-z0-9][a-z0-9-]{5,})/i);
    return { date, storeId: store ? store.id : null, ref: refM ? refM[1] : null };
  }

  // ---------- exportar ----------

  function listAsText(state) {
    const groups = groupList(state);
    const lines = [];
    for (const [cat, entries] of groups) {
      lines.push(`*${cat}*`);
      for (const l of entries) {
        const it = state.items[l.itemId];
        lines.push(`- ${l.qty !== 1 ? l.qty + ' x ' : ''}${it.name}${l.note ? ` (${l.note})` : ''}`);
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

  // Pedido para el comparador de precios (scripts/compare-prices.js).
  // queries: los nombres con que lo compraste, del más reciente al más viejo.
  function comparisonRequest(state, entries = state.list) {
    return {
      items: entries.map((l) => {
        const it = state.items[l.itemId];
        if (!it) return null;
        const kg = /\(kg\)|\bkg\b/i.test(it.name) || !Number.isInteger(l.qty);
        return { id: it.id, name: it.name.replace(/\s*\([^)]*\)/g, '').trim(), qty: l.qty || 1, unit: kg ? 'kg' : 'u', queries: [...(it.raw ? it.raw : it.aliases)].reverse().slice(0, 3) };
      }).filter(Boolean),
    };
  }

  // Link que arma el carrito en la web del súper con lo encontrado en la última comparación.
  // Devuelve { urls (vacío si el súper no lo permite), items: [{name, product, qty, link}], missing: [nombres] }.
  // Si el súper mezcla cantidades distintas en un mismo link (cartSplit), arma un link por cantidad:
  // se abren uno tras otro y se van sumando al mismo carrito.
  function cartFor(result, storeId, itemIds) {
    const store = result && result.stores && result.stores[storeId];
    if (!store) return null;
    const ids = itemIds || Object.keys(result.items || {});
    const items = [];
    const missing = [];
    for (const id of ids) {
      const it = result.items[id];
      if (!it) continue;
      const p = it.prices && it.prices[storeId];
      if (!p || !p.sku) { missing.push(it.name); continue; }
      items.push({ id, name: it.name, product: p.product, qty: p.cartQty || p.buyQty || 1, link: p.link, sku: p.sku, seller: p.seller || '1', sc: p.sc || '1', subtotal: p.subtotal });
    }
    const urls = [];
    if (store.cart !== false && store.base && items.length) {
      const groups = new Map();
      for (const x of items) {
        const key = store.cartSplit ? x.qty : 'all';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(x);
      }
      for (const [, g] of [...groups].sort((a, b) => (a[0] === 'all' ? 0 : a[0] - b[0]))) {
        const qs = g.map((x) => `sku=${encodeURIComponent(x.sku)}&qty=${x.qty}&seller=${encodeURIComponent(x.seller)}&sc=${encodeURIComponent(x.sc)}`).join('&');
        urls.push({ url: `${store.base}/checkout/cart/add?${qs}`, count: g.length, qty: store.cartSplit ? g[0].qty : null });
      }
    }
    return { urls, store, items, missing, total: items.reduce((a, x) => a + (x.subtotal || 0), 0) };
  }

  function searchUrl(store, item) {
    if (!store || !store.searchUrl) return null;
    return store.searchUrl.split('{q}').join(encodeURIComponent(item.name));
  }

  const api = {
    DAY, CATEGORIES, createState, migrate, normalize, parseNumber,
    findItem, getOrCreateItem, searchCatalog, expandTerms, otherNames, renameItem, mergeItems, deleteItem,
    inferCategory, setCategory, completions,
    addToList, removeFromList, typicalQty,
    intervalStats, predictions, dismissSuggestion, reviewItems, hideFromReview,
    comboSuggestions, priceInfo, estimatePrice, estimateTotal,
    recordTrip, checkout, applyImport, lastTripItems, parseReceipt, parseOrderMeta, cleanName, addAlias, bestMatches, listAsText, groupList, searchUrl, comparisonRequest, cartFor,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof self !== 'undefined' ? self : this);
