const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../scripts/compare-prices.js');

test('cuenta unidades por envase', () => {
  assert.equal(C.packCount('Rollo de cocina Carrefour Essential x3 50 paños'), 3);
  assert.equal(C.packCount('Jabon Rexona Cotton Fresh 3 X 120 Gr'), 3);
  assert.equal(C.packCount('Jabón de Tocador Original 90 Grs x 3 Un Dove'), 3);
  assert.equal(C.packCount('Papel Higienico Doble Hoja 4x30 M Family Care'), 4);
  assert.equal(C.packCount('Saborizador Alicante panceta hierba sobre x 4 uni'), 4);
  assert.equal(C.packCount('Cerveza Heineken Premium 473 Ml Six Pack'), 6);
  assert.equal(C.packCount('Coca Cola X 2.25 Lt'), 1);
  assert.equal(C.packCount('Fideos coditos x500g'), 1);
  assert.equal(C.packCount('Cerveza Heineken Lata X 473 Cc'), 1);
});

test('lee tamaños, también en metros', () => {
  assert.deepEqual([...C.sizes('Coca Cola X 2.25 Lt')], ['2250ml']);
  assert.deepEqual([...C.sizes('Yerba 1 Kg')], ['1000g']);
  assert.deepEqual([...C.sizes('Papel higiénico Elite doble hoja 50 mts 4 uni')], ['50m']);
});

test('reconoce el mismo producto aunque cada súper lo nombre distinto', () => {
  assert.ok(C.sameProduct('Saborizador albahaca y ajo Alicante sobre x 4 uni', 'Sabor En Polvo Alicante Albaca Y Ajo X 4 Sobres'));
  assert.ok(C.sameProduct('Pan para hamburguesas artesano Bimbo x 4', 'Pan De Hamburguesa Artesano 4 Un 240 Grs Bimbo'));
  assert.ok(!C.sameProduct('Yerba Mate Playadito Suave 1 Kg', 'Yerba Mate Suave Playadito 500 Gr'), 'otro tamaño');
  assert.ok(!C.sameProduct('Cerveza Heineken Lata X 473 Cc', 'Cerveza Heineken S/alcohol X473 Cc'), 'otra variante');
  assert.ok(!C.sameProduct('Papel Elite Ultra Suave doble hoja 50 mts 4 uni', 'Papel Elite Ultra Suave doble hoja 30 mts 4 uni'), 'otros metros');
});

test('aplica promos por cantidad, no las de tarjeta', () => {
  const p = [C.parsePromo('PROMO-2do al 70% Max 8 unidades'), C.parsePromo('Tarjeta Carrefour 15%')];
  assert.equal(C.applyPromos(1000, 2, p).subtotal, 1300);
  assert.equal(C.applyPromos(1000, 1, p).subtotal, 1000);
  assert.equal(C.applyPromos(1000, 3, [C.parsePromo('3x2')]).subtotal, 2000);
});
