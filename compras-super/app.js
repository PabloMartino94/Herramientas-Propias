/* Interfaz de Compras Super. La lógica de aprendizaje vive en engine.js */
(function () {
  'use strict';
  const E = window.Engine;
  const KEY = 'compras-super:v1';
  const $ = (s, el = document) => el.querySelector(s);

  let state = load();
  let acIndex = -1;
  let orderDraft = [];
  let orderMeta = {};

  // ---------- persistencia ----------
  // COMPRAS_SEED: historial inicial opcional que se inyecta al publicar (ver scripts/build-single.js).
  function seed() {
    return window.COMPRAS_SEED ? E.migrate(JSON.parse(JSON.stringify(window.COMPRAS_SEED))) : E.createState();
  }
  function load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { console.warn('Sin almacenamiento local', e); }
    if (!raw) return seed();
    try { return E.migrate(JSON.parse(raw)); }
    catch (e) { console.warn('No se pudo leer el estado', e); return seed(); }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { toast('⚠️ No se pudo guardar (almacenamiento lleno o bloqueado)'); }
  }
  function commit() { save(); render(); }

  // ---------- helpers ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => n == null ? '' : new Intl.NumberFormat('es-AR', { style: 'currency', currency: state.settings.currency || 'ARS', maximumFractionDigits: n < 100 ? 2 : 0 }).format(n);
  const storeById = (id) => state.stores.find((s) => s.id === id);
  const storeName = (id) => (storeById(id) || {}).name || id || '—';
  const todayISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }
  function askConfirm(msg, okLabel = 'Aceptar', danger = false) {
    return new Promise((resolve) => {
      const d = $('#confirmDialog');
      $('#confirmMsg').textContent = msg;
      $('#confirmYes').textContent = okLabel;
      $('#confirmYes').className = 'btn ' + (danger ? 'danger' : 'primary');
      d.returnValue = '';
      d.addEventListener('close', () => resolve(d.returnValue === 'yes'), { once: true });
      d.showModal();
    });
  }
  function daysText(n) { return n === 1 ? '1 día' : `${n} días`; }

  // ---------- render general ----------
  function render() {
    renderStores();
    renderSuggestions();
    renderList();
    renderProducts();
    renderSettings();
  }

  function renderStores() {
    const opts = state.stores.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
    const sel = $('#storeSelect');
    sel.innerHTML = opts;
    sel.value = state.currentStore;
    const os = $('#orderStore');
    const prev = os.value;
    os.innerHTML = opts;
    os.value = prev && storeById(prev) ? prev : state.currentStore;
  }

  // ---------- sugerencias ----------
  function renderSuggestions() {
    const all = E.predictions(state);
    const preds = all.filter((p) => !p.stale).slice(0, 10);
    const stale = all.filter((p) => p.stale);
    const combos = E.comboSuggestions(state, 4);
    let html = '';
    if (preds.length) {
      html += `<div class="card"><h4>Te puede estar faltando <button class="btn small" data-act="add-all">Agregar todo</button></h4>`;
      for (const p of preds) {
        const late = p.daysSince > p.interval ? ' · <b>atrasado</b>' : '';
        html += `<div class="sugg">
          <span class="name">${esc(p.item.name)}${p.qty !== 1 ? ` <small>×${fmtQty(p.qty)}</small>` : ''}
            <span class="why">Lo comprás cada ~${daysText(p.interval)} · hace ${daysText(p.daysSince)}${late}</span></span>
          <button class="btn small primary" data-act="add-pred" data-id="${p.item.id}">+</button>
          <button class="btn small ghost" data-act="dismiss" data-id="${p.item.id}" title="No lo necesito ahora">No ahora</button>
        </div>`;
      }
      html += '</div>';
    }
    if (stale.length) {
      html += `<details class="card"${preds.length ? '' : ' open'}><summary><b>Lo que solías comprar</b> <span class="hint">${stale.length} productos sin registrar hace mucho</span></summary>
        <p class="hint">Si los compraste en el súper sin anotarlos, no pasa nada: cuando registres la próxima compra se reacomoda solo.</p>`;
      for (const p of stale.slice(0, 15)) {
        html += `<div class="sugg">
          <span class="name">${esc(p.item.name)}${p.qty !== 1 ? ` <small>×${fmtQty(p.qty)}</small>` : ''}
            <span class="why">Cada ~${daysText(p.interval)} · ${p.item.purchases.length} compras registradas</span></span>
          <button class="btn small primary" data-act="add-pred" data-id="${p.item.id}">+</button>
          <button class="btn small ghost" data-act="dismiss" data-id="${p.item.id}" title="No lo necesito ahora">No ahora</button>
        </div>`;
      }
      html += '</details>';
    }
    if (combos.length) {
      html += `<div class="card"><h4>Solés llevar también</h4>`;
      for (const c of combos) {
        html += `<div class="sugg">
          <span class="name">${esc(c.item.name)}<span class="why">con ${esc(c.with.name)} (${Math.round(Math.min(c.support, 1) * 100)}% de las veces)</span></span>
          <button class="btn small primary" data-act="add-combo" data-id="${c.item.id}">+</button>
        </div>`;
      }
      html += '</div>';
    }
    $('#suggestions').innerHTML = html;
  }

  // ---------- lista ----------
  function renderList() {
    const wrap = $('#listWrap');
    if (!state.list.length) {
      const hasHistory = Object.keys(state.items).length > 0;
      wrap.innerHTML = `<div class="empty">${hasHistory
        ? 'La lista está vacía. Agregá productos o tomá las sugerencias de arriba.'
        : 'Empezá agregando lo que necesitás, o cargá un pedido anterior en <b>📥 Pedido</b> para que aprenda tus hábitos.'}</div>`;
      $('#listFooter').hidden = true;
      return;
    }
    const store = storeById(state.currentStore);
    let html = '';
    for (const [cat, entries] of E.groupList(state)) {
      html += `<div class="cat-title">${esc(cat)}</div>`;
      for (const l of entries) {
        const it = state.items[l.itemId];
        const info = E.priceInfo(state, it);
        const est = E.estimatePrice(state, it, state.currentStore);
        let sub = '';
        if (info && info.cheapest && info.cheapest.store !== state.currentStore && est && info.cheapest.price < est * 0.95) {
          sub = `<small>Más barato en ${esc(storeName(info.cheapest.store))}: ${money(info.cheapest.price)}</small>`;
        } else if (info && info.change > 0.1) {
          sub = `<small>⚠️ subió ${Math.round(info.change * 100)}% la última vez</small>`;
        }
        const url = E.searchUrl(store, it);
        html += `<div class="item ${l.checked ? 'checked' : ''}" data-id="${it.id}">
          <input type="checkbox" data-act="check" ${l.checked ? 'checked' : ''} aria-label="Comprado">
          <div class="iname" data-act="edit">${esc(it.name)}${sub}</div>
          <div class="ctrls">
            <div class="qty"><button data-act="dec" aria-label="Menos">−</button><span>${fmtQty(l.qty)}</span><button data-act="inc" aria-label="Más">+</button></div>
            <input class="price" type="number" inputmode="decimal" min="0" step="any" data-act="price"
              placeholder="${est != null ? esc(Math.round(est)) : '$'}" value="${l.price != null ? esc(l.price) : ''}" aria-label="Precio unitario">
            ${url ? `<a class="icon-link" href="${esc(url)}" target="_blank" rel="noopener" title="Buscar en ${esc(store.name)}">🔍</a>` : ''}
            <button class="btn ghost small" data-act="remove" aria-label="Quitar">✕</button>
          </div>
        </div>`;
      }
    }
    wrap.innerHTML = html;
    const { total, missing } = E.estimateTotal(state, state.currentStore);
    const checked = state.list.filter((l) => l.checked).length;
    $('#totalLabel').textContent = `${state.list.length} ${state.list.length === 1 ? 'producto' : 'productos'}${total ? ' · ~' + money(total) : ''}`;
    $('#totalMissing').textContent = [checked ? `${checked} tildados` : '', missing ? `${missing} sin precio conocido` : ''].filter(Boolean).join(' · ');
    $('#listFooter').hidden = false;
  }
  function fmtQty(q) { return Number.isInteger(q) ? q : (+q).toFixed(2).replace(/\.?0+$/, ''); }

  // ---------- productos ----------
  function renderProducts() {
    const f = E.normalize($('#prodFilter').value);
    const items = Object.values(state.items)
      .filter((it) => !f || it.key.includes(f) || it.aliases.some((a) => a.includes(f)))
      .sort((a, b) => b.purchases.length - a.purchases.length || a.name.localeCompare(b.name));
    $('#prodStats').textContent = `${Object.keys(state.items).length} productos · ${state.trips.length} compras registradas`;
    if (!items.length) {
      $('#prodList').innerHTML = '<div class="empty">Todavía no hay productos. Registrá compras para que aparezcan acá.</div>';
      return;
    }
    $('#prodList').innerHTML = items.map((it) => {
      const st = E.intervalStats(it);
      const info = E.priceInfo(state, it);
      const meta = [
        esc(it.category),
        `${it.purchases.length} ${it.purchases.length === 1 ? 'compra' : 'compras'}`,
        st ? `cada ~${daysText(Math.round(st.interval))} (confianza ${Math.round(st.confidence * 100)}%)` : 'frecuencia: falta historial',
        info ? `último ${money(info.last.price)}` : '',
        info && info.cheapest && Object.keys(info.byStore).length > 1 ? `más barato: ${esc(storeName(info.cheapest.store))} ${money(info.cheapest.price)}` : '',
        it.dismissals ? `descartada ${it.dismissals}×` : '',
      ].filter(Boolean).map((m) => `<span>${m}</span>`).join('');
      const badge = info && Math.abs(info.change) > 0.05
        ? `<span class="badge ${info.change > 0 ? 'up' : ''}">${info.change > 0 ? '▲' : '▼'} ${Math.abs(Math.round(info.change * 100))}%</span>` : '';
      return `<div class="card prod" data-id="${it.id}">
        <b class="iname" data-act="edit">${esc(it.name)}</b>
        <div class="actions">${badge}<button class="btn small" data-act="add-prod">+ Lista</button></div>
        <div class="meta">${meta}</div>
      </div>`;
    }).join('');
  }

  // ---------- ajustes ----------
  function renderSettings() {
    const thr = state.settings.suggestThreshold;
    $('#thr').value = thr;
    $('#thrOut').textContent = Math.round(thr * 100) + '%';
    if (document.activeElement && $('#storesEdit').contains(document.activeElement)) return; // no pisar lo que se está editando
    $('#storesEdit').innerHTML = state.stores.map((s, i) => `<div class="store-row" data-i="${i}">
      <input data-f="name" value="${esc(s.name)}" aria-label="Nombre">
      <input class="url" data-f="searchUrl" value="${esc(s.searchUrl)}" placeholder="https://…{q}…" aria-label="URL de búsqueda">
      <button class="btn small danger" data-act="del-store" aria-label="Eliminar">✕</button>
    </div>`).join('');
  }

  // ---------- autocompletado ----------
  function updateAC() {
    const q = $('#addInput').value;
    const parsed = parseInput(q);
    const res = parsed ? E.completions(state, parsed.name) : [];
    const ul = $('#acList');
    acIndex = -1;
    if (!res.length) { ul.hidden = true; ul.innerHTML = ''; return; }
    ul.innerHTML = res.map((it, i) => `<li role="option" data-i="${i}" data-name="${esc(it.name)}">${esc(it.name)}<small>${esc(it.category)}</small></li>`).join('');
    ul.hidden = false;
  }
  function parseInput(v) {
    if (!v.trim()) return null;
    const r = E.parseReceipt(v)[0];
    return r ? { name: r.name, qty: r.qty !== 1 ? r.qty : null } : { name: v.trim(), qty: null };
  }
  function addFromInput(nameOverride) {
    const parsed = parseInput($('#addInput').value);
    if (!parsed && !nameOverride) return;
    const name = nameOverride || parsed.name;
    E.addToList(state, name, { qty: parsed && parsed.qty });
    $('#addInput').value = '';
    $('#acList').hidden = true;
    commit();
    $('#addInput').focus();
  }

  // ---------- pedido ----------
  // Para cada línea del pedido: ¿es un producto que ya conozco? (por alias o parecido)
  function matchDraft() {
    for (const r of orderDraft) {
      r.candidates = E.bestMatches(state, r.name, 3);
      const top = r.candidates[0];
      if (r.target === undefined) r.target = top && top.score >= 0.99 ? top.item.id : '';
    }
  }
  function renderOrderPreview() {
    const el = $('#orderPreview');
    if (!orderDraft.length) { el.innerHTML = ''; return; }
    const rows = orderDraft.map((r, i) => {
      const opts = [`<option value="">＋ Nuevo producto</option>`]
        .concat((r.candidates || []).map((c) => `<option value="${c.item.id}" ${r.target === c.item.id ? 'selected' : ''}>= ${esc(c.item.name)}</option>`))
        .join('');
      return `<div class="preview-row" data-i="${i}">
        <input type="checkbox" data-f="on" ${r.on ? 'checked' : ''} aria-label="Incluir">
        <div class="pv-name">
          <input type="text" data-f="name" value="${esc(r.name)}" aria-label="Nombre">
          <select data-f="target" class="${r.target ? 'known' : 'new'}" aria-label="Guardar como">${opts}</select>
        </div>
        <input type="number" data-f="qty" value="${esc(r.qty)}" min="0" step="any" aria-label="Cantidad">
        <input type="number" data-f="price" value="${r.price ?? ''}" min="0" step="any" placeholder="$ unit." aria-label="Precio unitario">
      </div>`;
    }).join('');
    const known = orderDraft.filter((r) => r.target).length;
    const total = orderDraft.filter((r) => r.on).reduce((a, r) => a + (r.price || 0) * (r.qty || 1), 0);
    el.innerHTML = `<div class="card"><h4>${orderDraft.length} productos · ${money(total)}</h4>
      <p class="hint">${known} reconocidos, ${orderDraft.length - known} nuevos. Si un producto nuevo es algo que ya comprás con otro nombre, elegilo en el menú: la próxima vez lo reconoce solo.</p>
      <div class="preview-row hint"><span></span><span>Producto · se guarda como</span><span>Cant.</span><span>$ unit.</span></div>
      ${rows}
      <div class="actions" style="margin-top:.6rem"><span class="grow"></span>
        <button class="btn" data-act="order-cancel">Cancelar</button>
        <button class="btn primary" data-act="order-save">Registrar compra</button></div></div>`;
  }

  // ---------- diálogo de producto ----------
  let editingId = null;
  function openEdit(id) {
    const it = state.items[id];
    if (!it) return;
    editingId = id;
    $('#dlgName').value = it.name;
    $('#dlgCat').innerHTML = E.CATEGORIES.map((c) => `<option ${c === it.category ? 'selected' : ''}>${esc(c)}</option>`).join('');
    $('#dlgMerge').innerHTML = '<option value="">— no unir —</option>' + Object.values(state.items)
      .filter((o) => o.id !== id).sort((a, b) => a.name.localeCompare(b.name))
      .map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join('');
    const last = it.purchases.slice(-5).reverse().map((p) =>
      `${new Date(p.t).toLocaleDateString('es-AR')} · ${fmtQty(p.qty)} u${p.price ? ' · ' + money(p.price) : ''} · ${esc(storeName(p.store))}`).join('<br>');
    $('#dlgInfo').innerHTML = last ? `<b>Últimas compras</b><br>${last}` : 'Sin compras registradas todavía.';
    $('#itemDialog').showModal();
  }
  $('#itemDialog').addEventListener('close', () => {
    const v = $('#itemDialog').returnValue;
    const it = state.items[editingId];
    if (!it) return;
    if (v === 'save') {
      E.renameItem(state, it.id, $('#dlgName').value);
      if ($('#dlgCat').value !== it.category) E.setCategory(state, it.id, $('#dlgCat').value);
      const mergeInto = $('#dlgMerge').value;
      if (mergeInto) { E.mergeItems(state, mergeInto, it.id); toast('Productos unidos'); }
      commit();
    } else if (v === 'delete') {
      const id = it.id;
      askConfirm(`¿Eliminar "${it.name}" y todo su historial?`, 'Eliminar', true)
        .then((ok) => { if (ok) { E.deleteItem(state, id); commit(); } });
    }
    editingId = null;
  });

  // ---------- eventos ----------
  $('#addForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const sel = acIndex >= 0 ? $('#acList').children[acIndex] : null;
    addFromInput(sel ? sel.dataset.name : null);
  });
  $('#addInput').addEventListener('input', updateAC);
  $('#addInput').addEventListener('keydown', (e) => {
    const lis = $('#acList').children;
    if (!lis.length || $('#acList').hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      acIndex = (acIndex + (e.key === 'ArrowDown' ? 1 : -1) + lis.length) % lis.length;
      [...lis].forEach((li, i) => li.classList.toggle('sel', i === acIndex));
    } else if (e.key === 'Escape') { $('#acList').hidden = true; }
  });
  $('#addInput').addEventListener('blur', () => setTimeout(() => { $('#acList').hidden = true; }, 150));
  $('#acList').addEventListener('mousedown', (e) => {
    const li = e.target.closest('li');
    if (li) { e.preventDefault(); addFromInput(li.dataset.name); }
  });

  $('#storeSelect').addEventListener('change', (e) => { state.currentStore = e.target.value; commit(); });

  $('#suggestions').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const id = b.dataset.id;
    if (b.dataset.act === 'add-pred' || b.dataset.act === 'add-combo') {
      E.addToList(state, state.items[id].name, { source: b.dataset.act === 'add-pred' ? 'prediccion' : 'combo' });
    } else if (b.dataset.act === 'dismiss') {
      E.dismissSuggestion(state, id);
      toast('Entendido, lo voy a sugerir con menos frecuencia');
    } else if (b.dataset.act === 'add-all') {
      for (const p of E.predictions(state).filter((x) => !x.stale).slice(0, 10)) E.addToList(state, p.item.name, { source: 'prediccion' });
    }
    commit();
  });

  $('#listWrap').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    const row = e.target.closest('.item');
    if (!b || !row) return;
    const l = state.list.find((x) => x.itemId === row.dataset.id);
    if (!l) return;
    const step = l.qty < 1 || !Number.isInteger(l.qty) ? 0.25 : 1;
    switch (b.dataset.act) {
      case 'check': l.checked = b.checked; break;
      case 'inc': l.qty = +(l.qty + step).toFixed(2); break;
      case 'dec': l.qty = Math.max(step, +(l.qty - step).toFixed(2)); break;
      case 'remove': E.removeFromList(state, l.itemId); break;
      case 'edit': openEdit(l.itemId); return;
      default: return;
    }
    commit();
  });
  $('#listWrap').addEventListener('change', (e) => {
    if (e.target.dataset.act !== 'price') return;
    const row = e.target.closest('.item');
    const l = state.list.find((x) => x.itemId === row.dataset.id);
    const v = E.parseNumber(e.target.value);
    l.price = v > 0 ? v : null;
    commit();
  });

  $('#btnCopy').addEventListener('click', async () => {
    const text = E.listAsText(state);
    try { await navigator.clipboard.writeText(text); toast('Lista copiada'); }
    catch { $('#backupText').value = text; toast('No se pudo copiar automáticamente'); }
  });
  // El link de WhatsApp se arma al tocarlo, con la lista del momento.
  $('#btnShare').addEventListener('click', (e) => {
    e.currentTarget.href = 'https://wa.me/?text=' + encodeURIComponent(E.listAsText(state));
  });
  $('#btnCheckout').addEventListener('click', async () => {
    const checked = state.list.filter((l) => l.checked).length;
    const n = checked || state.list.length;
    const msg = checked
      ? `¿Registrar la compra de ${n === 1 ? '1 producto tildado' : n + ' productos tildados'} en ${storeName(state.currentStore)}? Los no tildados quedan en la lista.`
      : `No tildaste nada: ¿registrar ${n === 1 ? 'el producto' : 'los ' + n + ' productos'} como comprados en ${storeName(state.currentStore)}?`;
    if (!(await askConfirm(msg, 'Registrar compra'))) return;
    const trip = E.checkout(state);
    commit();
    toast(`Compra registrada${trip.total ? ' · ' + money(trip.total) : ''}. ¡Aprendido!`);
  });

  // Pedido
  $('#orderDate').value = todayISO();
  $('#btnParse').addEventListener('click', () => {
    const text = $('#orderText').value;
    orderDraft = E.parseReceipt(text).map((r) => ({ ...r, on: true }));
    orderMeta = E.parseOrderMeta(text, state.stores);
    if (orderMeta.date) {
      const d = new Date(orderMeta.date);
      $('#orderDate').value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    if (orderMeta.storeId) $('#orderStore').value = orderMeta.storeId;
    if (!orderDraft.length) toast('No encontré productos en el texto');
    else if (orderMeta.ref && state.trips.some((t) => t.ref === orderMeta.ref)) toast(`Ojo: el pedido ${orderMeta.ref} ya está cargado`);
    matchDraft();
    renderOrderPreview();
  });
  $('#orderPreview').addEventListener('input', (e) => {
    const row = e.target.closest('.preview-row');
    if (!row || row.dataset.i == null) return;
    const r = orderDraft[+row.dataset.i];
    const f = e.target.dataset.f;
    if (f === 'on') r.on = e.target.checked;
    else if (f === 'target') { r.target = e.target.value; e.target.className = r.target ? 'known' : 'new'; }
    else if (f === 'name') r.name = e.target.value;
    else r[f] = E.parseNumber(e.target.value);
  });
  $('#orderPreview').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'order-cancel') { orderDraft = []; orderMeta = {}; renderOrderPreview(); return; }
    if (b.dataset.act === 'order-save') {
      const rows = orderDraft.filter((r) => r.on && r.name.trim());
      if (!rows.length) return;
      const [y, m, d] = $('#orderDate').value.split('-').map(Number);
      const t = y ? new Date(y, m - 1, d, 12).getTime() : Date.now();
      const store = $('#orderStore').value;
      const entries = rows.map((r) => r.target && state.items[r.target]
        ? { itemId: r.target, alias: r.name.trim(), qty: r.qty, price: r.price }
        : { name: r.name.trim(), qty: r.qty, price: r.price });
      const trip = E.recordTrip(state, entries, { t, store, source: 'pedido', ref: orderMeta.ref });
      if (trip && trip.duplicate) { toast(`El pedido ${trip.ref} ya estaba cargado`); return; }
      // Lo que estaba en la lista y vino en el pedido, sale de la lista.
      const ids = new Set(rows.map((r) => r.target || (E.findItem(state, r.name) || {}).id));
      state.list = state.list.filter((l) => !ids.has(l.itemId));
      orderDraft = [];
      orderMeta = {};
      $('#orderText').value = '';
      renderOrderPreview();
      commit();
      toast(`Pedido registrado: ${rows.length} productos`);
    }
  });

  // Productos
  $('#prodFilter').addEventListener('input', renderProducts);
  $('#prodList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    const card = e.target.closest('.prod');
    if (!b || !card) return;
    if (b.dataset.act === 'edit') openEdit(card.dataset.id);
    if (b.dataset.act === 'add-prod') { E.addToList(state, state.items[card.dataset.id].name); commit(); toast('Agregado a la lista'); }
  });

  // Ajustes
  $('#thr').addEventListener('input', (e) => { state.settings.suggestThreshold = +e.target.value; commit(); });
  $('#storesEdit').addEventListener('change', (e) => {
    const row = e.target.closest('.store-row');
    if (!row) return;
    state.stores[+row.dataset.i][e.target.dataset.f] = e.target.value.trim();
    save(); renderStores();
  });
  $('#storesEdit').addEventListener('click', (e) => {
    if (e.target.dataset.act !== 'del-store') return;
    if (state.stores.length <= 1) return toast('Tiene que quedar al menos un súper');
    const i = +e.target.closest('.store-row').dataset.i;
    const [s] = state.stores.splice(i, 1);
    if (state.currentStore === s.id) state.currentStore = state.stores[0].id;
    commit();
  });
  $('#btnAddStore').addEventListener('click', () => {
    state.stores.push({ id: 'super-' + Date.now().toString(36), name: 'Nuevo súper', searchUrl: 'https://www.google.com/search?q={q}' });
    commit();
    const rows = $('#storesEdit').querySelectorAll('[data-f=name]');
    rows[rows.length - 1].select();
    toast('Poné el nombre y la URL de búsqueda con {q}');
  });
  $('#btnExport') && $('#btnExport').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `compras-super-${todayISO()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  async function restore(text) {
    let data;
    try { data = JSON.parse(text); } catch { data = null; }
    if (!data || !data.items) { toast('Eso no es un respaldo válido'); return; }
    if (!(await askConfirm('Esto reemplaza todos los datos actuales por los del respaldo. ¿Seguir?', 'Reemplazar', true))) return;
    state = E.migrate(data);
    commit();
    toast('Respaldo restaurado');
  }
  $('#importFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) restore(await f.text());
  });
  $('#btnRestoreText').addEventListener('click', () => restore($('#backupText').value.trim()));
  $('#btnCopyBackup').addEventListener('click', async () => {
    const text = JSON.stringify(state);
    try { await navigator.clipboard.writeText(text); toast('Respaldo copiado'); }
    catch { $('#backupText').value = text; $('#backupText').select(); toast('Copialo desde el cuadro de abajo'); }
  });
  $('#btnReset').addEventListener('click', async () => {
    if (!(await askConfirm('¿Borrar TODO el historial y la lista? No se puede deshacer salvo que tengas un respaldo.', 'Borrar todo', true))) return;
    state = E.createState();
    commit();
  });
  $('#btnDemo').addEventListener('click', async () => {
    if (Object.keys(state.items).length && !(await askConfirm('Se van a sumar compras de ejemplo a tus datos. ¿Seguir?'))) return;
    loadDemo();
    commit();
    toast('Datos de ejemplo cargados');
  });

  function loadDemo() {
    const now = Date.now();
    const D = E.DAY;
    const plan = [
      ['Leche entera 1L', 7, 2, 1200], ['Pan lactal', 7, 1, 2600], ['Yerba 1kg', 14, 1, 5900],
      ['Fideos spaghetti', 10, 2, 1400], ['Salsa de tomate', 10, 1, 1300], ['Queso rallado', 20, 1, 2800],
      ['Detergente', 30, 1, 2400], ['Papel higiénico x4', 15, 1, 3900], ['Banana', 7, 1, 1800],
      ['Huevos x12', 10, 1, 4200], ['Café molido', 25, 1, 7800],
    ];
    const stores = state.stores.map((s) => s.id);
    for (let day = 84; day >= 2; day--) {
      const t = now - day * D;
      const entries = plan
        .filter(([, every], i) => Math.round(day + i) % every === 0)
        .map(([name, , qty, price]) => ({ name, qty, price: Math.round(price * (1 + (84 - day) * 0.002) * (0.95 + Math.random() * 0.1)) }));
      if (entries.length) E.recordTrip(state, entries, { t, store: stores[day % Math.min(3, stores.length)], source: 'demo' });
    }
  }

  if (window.COMPRAS_SEED) {
    $('#btnSeed').hidden = false;
    $('#btnSeed').addEventListener('click', async () => {
      if (!(await askConfirm('Esto reemplaza tus datos actuales por el historial importado de tus mails. ¿Seguir?', 'Reemplazar', true))) return;
      state = seed();
      commit();
      toast('Historial de pedidos cargado');
    });
  }

  // Navegación
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + b.dataset.view));
    window.scrollTo(0, 0);
  }));

  // Sincroniza si se edita en otra pestaña
  window.addEventListener('storage', (e) => { if (e.key === KEY) { state = load(); render(); } });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  render();
})();
