const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../engine.js');

const DAY = E.DAY;
const T0 = new Date('2026-01-01T12:00:00').getTime();

test('normaliza nombres y reconoce el mismo producto', () => {
  const s = E.createState();
  const a = E.getOrCreateItem(s, 'Yerba  Mate ');
  const b = E.getOrCreateItem(s, 'yerba mate');
  assert.equal(a.id, b.id);
  assert.equal(E.normalize('Azúcar Común'), 'azucar comun');
});

test('parseNumber entiende formatos locales', () => {
  assert.equal(E.parseNumber('1.234,50'), 1234.5);
  assert.equal(E.parseNumber('1234.50'), 1234.5);
  assert.equal(E.parseNumber('$ 2.300'), 2300);
  assert.equal(E.parseNumber('1,5'), 1.5);
  assert.equal(E.parseNumber('12.345.678'), 12345678);
});

test('infiere categoría y aprende de las correcciones', () => {
  const s = E.createState();
  assert.equal(E.inferCategory(s, 'Leche entera 1L'), 'Lácteos y huevos');
  assert.equal(E.inferCategory(s, 'Detergente Magistral'), 'Limpieza');
  assert.equal(E.inferCategory(s, 'Te verde'), 'Almacén');
  assert.equal(E.inferCategory(s, 'Salsa de tomate'), 'Almacén');
  assert.equal(E.inferCategory(s, 'Tomate perita'), 'Frutas y verduras');
  const it = E.getOrCreateItem(s, 'Tofu firme');
  assert.equal(it.category, 'Otros');
  E.setCategory(s, it.id, 'Congelados');
  assert.equal(E.inferCategory(s, 'Tofu ahumado'), 'Congelados');
});

test('predice reposición según intervalos y respeta el descarte', () => {
  const s = E.createState();
  for (let i = 0; i < 5; i++) E.recordTrip(s, [{ name: 'Leche', qty: 2, price: 1000 }], { t: T0 + i * 7 * DAY });
  const last = T0 + 4 * 7 * DAY;
  assert.equal(E.predictions(s, last + 3 * DAY).length, 0, 'todavía no toca');
  const p = E.predictions(s, last + 7 * DAY);
  assert.equal(p.length, 1);
  assert.equal(p[0].interval, 7);
  assert.equal(p[0].qty, 2);
  E.dismissSuggestion(s, p[0].item.id, last + 7 * DAY);
  assert.equal(E.predictions(s, last + 8 * DAY).length, 0, 'pospuesto');
  assert.ok(E.intervalStats(p[0].item).interval > 7, 'aprende que dura más');
});

test('los intervalos recientes pesan más', () => {
  const s = E.createState();
  const days = [0, 14, 28, 42, 49, 56, 63];
  for (const d of days) E.recordTrip(s, [{ name: 'Pan' }], { t: T0 + d * DAY });
  const st = E.intervalStats(E.findItem(s, 'pan'));
  assert.ok(st.interval < 10, `esperaba < 10, fue ${st.interval}`);
});

test('sugiere productos que se compran juntos', () => {
  const s = E.createState();
  for (let i = 0; i < 3; i++) E.recordTrip(s, [{ name: 'Fideos' }, { name: 'Salsa de tomate' }, { name: 'Queso rallado' }], { t: T0 + i * 10 * DAY });
  E.recordTrip(s, [{ name: 'Fideos' }], { t: T0 + 40 * DAY });
  E.addToList(s, 'Fideos');
  const c = E.comboSuggestions(s).map((x) => x.item.name);
  assert.ok(c.includes('Salsa de tomate'));
  assert.ok(c.includes('Queso rallado'));
});

test('checkout registra tildados y deja el resto', () => {
  const s = E.createState();
  E.addToList(s, 'Arroz');
  const b = E.addToList(s, 'Aceite');
  b.checked = true;
  b.price = 3000;
  const trip = E.checkout(s, { t: T0, store: 'dia' });
  assert.equal(trip.items, 1);
  assert.equal(s.list.length, 1);
  const info = E.priceInfo(s, E.findItem(s, 'aceite'));
  assert.equal(info.cheapest.store, 'dia');
  assert.equal(info.cheapest.price, 3000);
});

test('precios por súper y alerta de suba', () => {
  const s = E.createState();
  E.recordTrip(s, [{ name: 'Café', price: 5000 }], { t: T0, store: 'jumbo' });
  E.recordTrip(s, [{ name: 'Café', price: 4500 }], { t: T0 + DAY, store: 'dia' });
  E.recordTrip(s, [{ name: 'Café', price: 6000 }], { t: T0 + 2 * DAY, store: 'jumbo' });
  const info = E.priceInfo(s, E.findItem(s, 'cafe'));
  assert.equal(info.cheapest.store, 'dia');
  assert.ok(info.change > 0.1);
  assert.equal(E.estimatePrice(s, E.findItem(s, 'cafe'), 'jumbo'), 6000);
});

test('parsea un pedido pegado', () => {
  const txt = `Tu pedido
2 x Leche entera La Serenísima 1L   $ 2.400,00
Yerba Playadito 1kg $5.890
Banana x 3   1.500,00
- Papel higiénico
Subtotal $ 9.790
Envío $ 0`;
  const r = E.parseReceipt(txt);
  assert.equal(r.length, 4);
  assert.deepEqual(r[0], { name: 'Leche entera La Serenísima 1L', qty: 2, price: 1200, lineTotal: 2400 });
  assert.equal(r[1].price, 5890);
  assert.equal(r[2].name, 'Banana');
  assert.equal(r[2].qty, 3);
  assert.equal(r[3].name, 'Papel higiénico');
  assert.equal(r[3].price, null);
});

test('renombrar recuerda el alias y unir combina historial', () => {
  const s = E.createState();
  E.recordTrip(s, [{ name: 'Coca 2.25' }], { t: T0 });
  E.recordTrip(s, [{ name: 'Coca Cola 2,25L' }], { t: T0 + 5 * DAY });
  const a = E.findItem(s, 'coca 2.25');
  const b = E.findItem(s, 'coca cola 2,25l');
  E.mergeItems(s, a.id, b.id);
  assert.equal(a.purchases.length, 2);
  assert.equal(E.findItem(s, 'Coca Cola 2,25L').id, a.id);
  E.renameItem(s, a.id, 'Gaseosa cola 2.25L');
  assert.equal(E.findItem(s, 'coca 2.25').id, a.id);
});

test('autocompletado prioriza lo más comprado', () => {
  const s = E.createState();
  E.recordTrip(s, [{ name: 'Leche descremada' }], { t: T0 });
  for (let i = 0; i < 4; i++) E.recordTrip(s, [{ name: 'Leche entera' }], { t: T0 + i * DAY });
  const r = E.completions(s, 'lech');
  assert.equal(r[0].name, 'Leche entera');
});

test('migrate tolera estado viejo o roto', () => {
  assert.ok(E.migrate(null).items);
  const m = E.migrate({ items: {}, stores: [] });
  assert.ok(m.stores.length > 0);
});

// ---- formatos reales de mails de supermercado (datos de ejemplo) ----

const VEA_MAIL = `| Hola, Juan |
| ¡Tu pedido Nº v12345678ABCD-01 ha sido realizado con éxito! |
| Entrega Tipo de entrega: Envío a domicilio Día elegido: 13/08/2025 Horario elegido: 13:00 hasta las 16:00 |
| Pago Forma de pago: Tarjeta de Débito Total: $ 20.000,00 |
| Producto | Precio | Cantidad | Subtotal |
|---|---|---|---|
| | Yerba Mate Playadito Suave 1 Kg PLAYADITO | $ 4.500,00 | 1 | $ 4500,00 |
| | Fideos Terrabusi Coditos X500g TERRABUSI | $ 1.050,00 | 2 | $ 2100,00 |
| | Carne Molida De Novillo Por Kg CARNICERIA PROPIA | $ 8999 x kg | 1.5kg | $ 13498,50 |
| Subtotal | $ 20.098,50 |
| Envio | $ 3.499,00 |
| OFERTA PLAYADITO | $ -500,00 |
| Total | $ 20.000,00 |`;

const MODO_MAIL = `ModoMarket
ARS$ 9.000,00 en un pago
## Compra #1111222233334-01
| Productos | ARS$ 9.000,00 |
Agendado para
25/11/2025 entre 8:00 y 13:00
| Coca Cola X 2.25 Lt 2 un. ARS$ 3.700,00 ------------------------------ |
| Fideos Lucchetti Coditos X 500 Gr 1 un. ARS$ 1.600,00 ------------------------------ |
Tu pedido será entregado en el día y horario acordado.`;

test('lee la tabla de un mail de Vea', () => {
  const r = E.parseReceipt(VEA_MAIL);
  assert.deepEqual(r.map((x) => x.name), ['Yerba Mate Playadito Suave 1 Kg', 'Fideos Terrabusi Coditos X500g', 'Carne Molida De Novillo Por Kg']);
  assert.equal(r[1].qty, 2);
  assert.equal(r[1].price, 1050);
  assert.equal(r[2].qty, 1.5);
  assert.equal(r[2].price, 8999);
  const s = E.createState();
  const m = E.parseOrderMeta(VEA_MAIL, s.stores);
  assert.equal(new Date(m.date).getDate(), 13);
  assert.equal(m.ref, 'v12345678ABCD-01');
});

test('lee un mail de ModoMarket (precio unitario)', () => {
  const r = E.parseReceipt(MODO_MAIL);
  assert.equal(r.length, 2);
  assert.deepEqual(r[0], { name: 'Coca Cola X 2.25 Lt', qty: 2, price: 3700, lineTotal: 7400 });
  const m = E.parseOrderMeta(MODO_MAIL, E.createState().stores);
  assert.equal(m.storeId, 'modomarket');
  assert.equal(m.ref, '1111222233334-01');
  assert.equal(new Date(m.date).getMonth(), 10);
});

test('agrupa variantes del mismo producto y no carga dos veces un pedido', () => {
  const s = E.createState();
  const fideos = E.getOrCreateItem(s, 'Fideos');
  const trip = E.recordTrip(s, [
    { itemId: fideos.id, alias: 'Fideos Terrabusi Coditos X500g', qty: 2, price: 1000 },
    { itemId: fideos.id, alias: 'Fideos Lucchetti Tirabuzón', qty: 1, price: 1600 },
  ], { t: T0, ref: 'A-1' });
  assert.equal(trip.items, 1);
  assert.equal(fideos.purchases.length, 1);
  assert.equal(fideos.purchases[0].qty, 3);
  assert.equal(fideos.purchases[0].price, 1200);
  assert.equal(E.findItem(s, 'fideos terrabusi coditos x500g').id, fideos.id, 'recuerda el alias');
  assert.ok(E.recordTrip(s, [{ name: 'Pan' }], { ref: 'A-1' }).duplicate);
});

test('propone productos conocidos para nombres nuevos', () => {
  const s = E.createState();
  E.getOrCreateItem(s, 'Fideos');
  E.getOrCreateItem(s, 'Puré de tomate');
  const pan = E.getOrCreateItem(s, 'Pan lactal');
  assert.equal(E.bestMatches(s, 'Fideos Don Vicente Rigatti X 500 G')[0].item.name, 'Fideos');
  assert.equal(E.bestMatches(s, 'Fideos Don Vicente Rigatti X 500 G')[0].score, 1);
  assert.equal(E.bestMatches(s, 'Pure Tomate La Huerta X 530 Gr')[0].item.name, 'Puré de tomate');
  E.addAlias(s, pan.id, 'Pan De Mesa Lactal X 460 Gr');
  assert.ok(E.bestMatches(s, 'Pan De Mesa Lactal X 460 Gr')[0].exact);
  assert.equal(E.bestMatches(s, 'Detergente Cif').length, 0);
});

test('separa lo que hace muchísimo no se registra', () => {
  const s = E.createState();
  for (let i = 0; i < 3; i++) E.recordTrip(s, [{ name: 'Yerba' }], { t: T0 + i * 10 * DAY });
  const last = T0 + 20 * DAY;
  assert.equal(E.predictions(s, last + 12 * DAY)[0].stale, false);
  assert.equal(E.predictions(s, last + 200 * DAY)[0].stale, true);
});

test('un hueco largo sin registrar no arruina el intervalo', () => {
  const s = E.createState();
  for (const d of [0, 30, 58, 90, 400]) E.recordTrip(s, [{ name: 'Fideos' }], { t: T0 + d * DAY });
  const st = E.intervalStats(E.findItem(s, 'fideos'));
  assert.ok(st.interval > 25 && st.interval < 35, `fue ${st.interval}`);
  assert.equal(st.skipped, 1);
});

test('repaso: todo lo comprado antes, sin lo que está en la lista ni lo descartado', () => {
  const s = E.createState();
  E.recordTrip(s, [{ name: 'Yerba' }, { name: 'Pan' }, { name: 'Café' }], { t: T0 });
  E.recordTrip(s, [{ name: 'Yerba' }], { t: T0 + 10 * DAY });
  E.addToList(s, 'Pan');
  E.hideFromReview(s, E.findItem(s, 'cafe').id);
  const r = E.reviewItems(s, T0 + 25 * DAY).map((x) => x.item.name);
  assert.deepEqual(r, ['Yerba']);
  E.recordTrip(s, [{ name: 'Sal' }], { t: T0 + 26 * DAY });
  assert.ok(E.reviewItems(s, T0 + 27 * DAY).some((x) => x.item.name === 'Café'), 'vuelve tras la compra');
});

test('arma el pedido para el comparador con los nombres originales', () => {
  const s = E.createState();
  const it = E.getOrCreateItem(s, 'Coca Cola');
  E.recordTrip(s, [{ itemId: it.id, alias: 'Coca Cola X 2.25 Lt', qty: 2 }], { t: T0 });
  E.addToList(s, 'Coca Cola');
  E.addToList(s, 'Carne molida (kg)', { qty: 1.5 });
  const req = E.comparisonRequest(s);
  assert.deepEqual(req.items[0].queries, ['Coca Cola X 2.25 Lt']);
  assert.equal(req.items[0].qty, 2);
  assert.equal(req.items[1].unit, 'kg');
  assert.equal(req.items[1].name, 'Carne molida');
});

test('encuentra productos por sinónimos y por cómo vinieron en el pedido', () => {
  const s = E.createState();
  const sab = E.getOrCreateItem(s, 'Saborizador en polvo');
  E.recordTrip(s, [{ itemId: sab.id, alias: 'Sabor En Polvo Panceta Y Hierbas 4 Un Alicante' }], { t: T0 });
  E.getOrCreateItem(s, 'Leche en polvo');
  const r = E.searchCatalog(s, 'caldo en polvo');
  assert.equal(r[0].item.id, sab.id);
  assert.ok(E.otherNames('caldo en polvo').includes('saborizador'));
  assert.equal(E.searchCatalog(s, 'panceta')[0].item.id, sab.id, 'por el nombre del pedido');
  assert.ok(E.otherNames('sabor en polvo albaca').includes('sabor en polvo albahaca'));
  assert.ok(E.expandTerms('carne picada').includes('carne molida'));
});

test('la nota de la compra va en la lista que se comparte', () => {
  const s = E.createState();
  const l = E.addToList(s, 'Saborizador en polvo', { qty: 3 });
  l.note = 'panceta, verdura, albahaca';
  assert.match(E.listAsText(s), /3 x Saborizador en polvo \(panceta, verdura, albahaca\)/);
});

test('una descripción propia ayuda a encontrar el producto pero no se busca en las webs', () => {
  const s = E.createState();
  const it = E.getOrCreateItem(s, 'Sabor en polvo (sobres)');
  E.addAlias(s, it.id, 'los paquetitos de caldo de sabor panceta, vegetales, albaca', { raw: false });
  assert.equal(E.searchCatalog(s, 'paquetitos de caldo')[0].item.id, it.id);
  E.addToList(s, 'Sabor en polvo (sobres)');
  const req = E.comparisonRequest(s);
  assert.equal(req.items[0].name, 'Sabor en polvo');
  assert.ok(!req.items[0].queries.some((q) => /paquetitos/.test(q)));
});

test('reconoce en un ticket productos que ya tenés con otro nombre', () => {
  const s = E.createState();
  for (const n of ['Sabor en polvo (sobres)', 'Pasta dental', 'Queso untable', 'Pan de hamburguesa', 'Pan lactal']) E.getOrCreateItem(s, n);
  const top = (n) => (E.bestMatches(s, n, 1)[0] || {}).item?.name;
  assert.equal(top('Saborizador finas hierbas Alicante sobre x4'), 'Sabor en polvo (sobres)');
  assert.equal(top('Crema dental Colgate maxima proteccion anticaries 180 g'), 'Pasta dental');
  assert.equal(top('Queso crema clasico La Serenisima pote 290 g'), 'Queso untable');
  assert.equal(top('Pan para hamburguesas artesano Bimbo x4'), 'Pan de hamburguesa');
  assert.equal(top('Pan de mesa lacteado Carrefour 600 g'), 'Pan lactal');
});

test('suma una compra cargada desde afuera, una sola vez, sobre los productos que ya tenés', () => {
  const s = E.createState();
  const sab = E.getOrCreateItem(s, 'Saborizador en polvo');
  E.recordTrip(s, [{ itemId: sab.id, qty: 1 }], { t: T0 });
  const imp = { id: 'carrefour-1', ref: 'carrefour-1', store: 'carrefour', date: new Date(T0 + 30 * DAY).toISOString(), items: [
    { name: 'Sabor en polvo (sobres)', alias: 'Saborizador finas hierbas Alicante sobre x4', qty: 1, price: 1550 },
    { name: 'Sabor en polvo (sobres)', alias: 'Saborizador panceta hierba Alicante sobre x4', qty: 1, price: 1550 },
    { name: 'Cerveza Andes lata 710', alias: 'Cerveza blanca Andes lata 710 cc', qty: 2, price: 2463.5 },
  ] };
  const trip = E.applyImport(s, imp);
  assert.equal(trip.items, 2);
  assert.equal(sab.purchases.length, 2, 'se sumó al producto que ya tenía');
  assert.equal(sab.purchases[1].qty, 2);
  assert.equal(E.findItem(s, 'Cerveza Andes lata 710').purchases[0].store, 'carrefour');
  assert.ok(E.applyImport(s, imp).duplicate, 'no se carga dos veces');
  assert.deepEqual(E.lastTripItems(s).map((i) => i.name).sort(), ['Cerveza Andes lata 710', 'Saborizador en polvo']);
});

test('dos compras separadas por meses no inventan un ritmo', () => {
  const s = E.createState();
  E.recordTrip(s, [{ name: 'Pan de hamburguesa' }], { t: T0 });
  E.recordTrip(s, [{ name: 'Pan de hamburguesa' }], { t: T0 + 300 * DAY });
  assert.equal(E.intervalStats(E.findItem(s, 'pan de hamburguesa')), null);
  assert.equal(E.reviewItems(s, T0 + 320 * DAY).length, 1, 'igual se ofrece en el repaso');
});

test('arma el link del carrito con lo encontrado en la comparación', () => {
  const result = {
    stores: {
      carrefour: { id: 'carrefour', name: 'Carrefour', base: 'https://www.carrefour.com.ar', cart: true },
      vea: { id: 'vea', name: 'Vea', base: 'https://www.vea.com.ar', cart: false },
    },
    items: {
      a: { name: 'Fideos', prices: { carrefour: { sku: '17904', seller: '1', sc: '1', cartQty: 2, product: 'Fideos coditos Lucchetti', subtotal: 3698 }, vea: { sku: '40184', sc: '34', cartQty: 2, link: 'https://www.vea.com.ar/x/p' } } },
      b: { name: 'Carne picada', prices: { carrefour: { sku: '57088', seller: '1', sc: '1', cartQty: 1, subtotal: 13490 } } },
      c: { name: 'Yerba', prices: {} },
    },
  };
  const c = E.cartFor(result, 'carrefour');
  assert.deepEqual(c.urls.map((u) => u.url), ['https://www.carrefour.com.ar/checkout/cart/add?sku=17904&qty=2&seller=1&sc=1&sku=57088&qty=1&seller=1&sc=1']);
  assert.deepEqual(c.missing, ['Yerba']);
  result.stores.carrefour.cartSplit = true;
  assert.deepEqual(E.cartFor(result, 'carrefour').urls.map((u) => u.url), [
    'https://www.carrefour.com.ar/checkout/cart/add?sku=57088&qty=1&seller=1&sc=1',
    'https://www.carrefour.com.ar/checkout/cart/add?sku=17904&qty=2&seller=1&sc=1',
  ], 'un link por cantidad, de menor a mayor');
  const v = E.cartFor(result, 'vea');
  assert.equal(v.urls.length, 0, 'Vea no acepta el link');
  assert.equal(v.items[0].link, 'https://www.vea.com.ar/x/p');
  assert.deepEqual(E.cartFor(result, 'carrefour', ['a']).items.map((x) => x.name), ['Fideos']);
});
