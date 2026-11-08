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
