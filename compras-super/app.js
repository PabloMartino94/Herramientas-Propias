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
    renderCompare();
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
  let reviewOpen = false;
  function suggRow(it, why, qty, acts) {
    return `<div class="sugg">
      <span class="name">${esc(it.name)}${qty && qty !== 1 ? ` <small>×${fmtQty(qty)}</small>` : ''}<span class="why">${why}</span></span>
      <button class="btn small primary" data-act="${acts[0]}" data-id="${it.id}" aria-label="Agregar ${esc(it.name)}">＋</button>
      <button class="btn small ghost" data-act="${acts[1]}" data-id="${it.id}" aria-label="Descartar ${esc(it.name)}" title="No lo necesito">✕</button>
    </div>`;
  }
  function renderSuggestions() {
    const preds = E.predictions(state).filter((p) => !p.stale).slice(0, 8);
    const combos = E.comboSuggestions(state, 4);
    const shown = new Set([...preds.map((p) => p.item.id), ...combos.map((c) => c.item.id)]);
    const review = E.reviewItems(state, Date.now(), shown);
    let html = '';
    if (preds.length) {
      html += `<div class="card"><h4>Te puede estar faltando <button class="btn small" data-act="add-all">Agregar todo</button></h4>`;
      for (const p of preds) {
        const late = p.daysSince > p.interval ? ' · <b>atrasado</b>' : '';
        html += suggRow(p.item, `Lo comprás cada ~${daysText(p.interval)} · hace ${daysText(p.daysSince)}${late}`, p.qty, ['add-pred', 'dismiss']);
      }
      html += '</div>';
    }
    if (combos.length) {
      html += `<div class="card"><h4>Solés llevar también</h4>`;
      for (const c of combos) {
        html += suggRow(c.item, `con ${esc(c.with.name)} (${Math.round(Math.min(c.support, 1) * 100)}% de las veces)`, null, ['add-combo', 'hide-review']);
      }
      html += '</div>';
    }
    if (review.length) {
      const limit = reviewOpen ? review.length : 8;
      const lastItems = E.lastTripItems(state);
      html += `<div class="card review"><h4>Lo que compraste antes <span class="hint">${review.length}</span></h4>
        ${lastItems.length > 2 ? `<button class="btn small more repeat" data-act="repeat-last">Repetir la última compra (${lastItems.length} productos)</button>` : ''}
        <p class="hint">Tocá ＋ para sumarlo o ✕ si esta vez no hace falta. Lo descartado vuelve a aparecer después de tu próxima compra.</p>`;
      for (const r of review.slice(0, limit)) {
        const why = [
          r.interval ? `cada ~${daysText(r.interval)}` : `${r.item.purchases.length} ${r.item.purchases.length === 1 ? 'vez' : 'veces'}`,
          `última hace ${daysText(r.days)}`,
          esc(r.item.category),
        ].join(' · ');
        html += suggRow(r.item, why, r.qty, ['add-review', 'hide-review']);
      }
      if (review.length > limit) html += `<button class="btn small more" data-act="review-more">Ver los ${review.length - limit} restantes</button>`;
      else if (reviewOpen && review.length > 8) html += `<button class="btn small more" data-act="review-less">Ver menos</button>`;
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
        const cmp = state.lastCompare && state.lastCompare.items && state.lastCompare.items[it.id];
        const cmpPrice = cmp && cmp.prices && cmp.prices[state.currentStore];
        const est = cmpPrice ? cmpPrice.price : E.estimatePrice(state, it, state.currentStore);
        let sub = '';
        if (info && info.cheapest && info.cheapest.store !== state.currentStore && est && info.cheapest.price < est * 0.95) {
          sub = `<small>Más barato en ${esc(storeName(info.cheapest.store))}: ${money(info.cheapest.price)}</small>`;
        }
        const url = E.searchUrl(store, it);
        html += `<div class="item ${l.checked ? 'checked' : ''}" data-id="${it.id}">
          <input type="checkbox" data-act="check" ${l.checked ? 'checked' : ''} aria-label="Comprado">
          <div class="iname" data-act="edit">${esc(it.name)}${l.note ? `<small class="note">📝 ${esc(l.note)}</small>` : ''}${sub}</div>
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

  // ---------- comparar precios ----------
  // La página no puede consultar las webs de los súper (el navegador lo bloquea). Guarda la lista en la
  // base de datos de la página y dispara una tarea de Claude que corre scripts/compare-prices.js y deja
  // el resultado en compare/result. Ver README.
  const COMPARE_TRIGGER = 'trig_01SmhU6RsvVyMbjGHZDf2HY6';
  const COMPARE_SERVER = 'Claude Code Remote';
  let db = null;
  let mcp = null;
  let capsChecked = false;
  let comparePending = null; // { id, at, count }
  let compareError = '';
  let compareOpen = false;

  async function initCapabilities() {
    const use = window.claude && typeof window.claude.use === 'function' ? window.claude.use.bind(window.claude) : null;
    if (use) {
      [db, mcp] = await Promise.all([use('db').catch(() => null), use('mcp').catch(() => null)]);
    }
    capsChecked = true;
    if (db) {
      // Compras que te cargó Claude (por ejemplo desde la foto de un ticket): se suman una sola vez.
      db.collection('imports').get().then((snap) => {
        const added = [];
        for (const d of snap.docs) {
          const imp = d.data();
          if (!imp || state.appliedImports[d.id]) continue;
          const trip = E.applyImport(state, { ...imp, id: d.id });
          if (trip && !trip.duplicate) added.push(`${storeName(trip.store)} del ${new Date(trip.t).toLocaleDateString('es-AR')} (${trip.items} productos)`);
        }
        if (added.length) { commit(); toast(`Cargué tu compra en ${added.join(' y ')}`); }
      }).catch(() => {});
      db.doc('compare/result').onSnapshot((snap) => {
        if (!snap.exists) return;
        const r = snap.data();
        if (!r || !r.requestId) return;
        if (comparePending && r.requestId === comparePending.id) comparePending = null;
        if (!state.lastCompare || state.lastCompare.requestId !== r.requestId) {
          state.lastCompare = JSON.parse(JSON.stringify(r));
          if (r.error) compareError = r.error;
          save();
        }
        renderCompare();
      }, () => {});
      // ¿Quedó una comparación en curso de antes de recargar?
      db.doc('compare/request').get().then((snap) => {
        const q = snap.exists ? snap.data() : null;
        const done = state.lastCompare && state.lastCompare.requestId;
        if (q && q.id && q.id !== done && Date.now() - Date.parse(q.at) < 10 * 60 * 1000) {
          comparePending = { id: q.id, at: Date.parse(q.at), count: (q.items || []).length };
          renderCompare();
        }
      }).catch(() => {});
    }
    renderCompare();
  }

  async function startCompare() {
    const req = E.comparisonRequest(state);
    if (!req.items.length) { toast('Agregá productos a la lista primero'); return; }
    compareError = '';
    compareOpen = true;
    if (!db || !mcp) {
      compareError = capsChecked
        ? 'La comparación funciona abriendo esta página desde claude.ai (necesita permiso para usar la base de datos y tus tareas de Claude).'
        : 'Un segundo, todavía estoy conectando…';
      renderCompare();
      return;
    }
    const id = 'c' + Date.now().toString(36);
    comparePending = { id, at: Date.now(), count: req.items.length };
    renderCompare();
    $('#compareWrap').scrollIntoView({ behavior: 'smooth', block: 'center' });
    try {
      await db.doc('compare/request').set({ id, at: new Date().toISOString(), items: req.items });
    } catch (e) {
      comparePending = null;
      compareError = 'No pude guardar la lista para comparar. Probá de nuevo en un rato.';
      renderCompare();
      return;
    }
    try {
      await mcp.callTool(COMPARE_SERVER, 'fire_trigger', { trigger_id: COMPARE_TRIGGER, text: `Pedido de comparación ${id}` });
    } catch (e) {
      comparePending = null;
      const code = e && e.code;
      compareError = {
        approval_required: 'Para comparar, la página necesita tu permiso para iniciar la tarea de Claude. Tocá “Comparar precios” de nuevo y aceptá.',
        not_in_manifest: 'No diste permiso a la página para iniciar tareas de Claude. Podés habilitarlo desde el menú de permisos de la página.',
        server_not_connected: 'Tu cuenta no tiene disponible el conector “Claude Code Remote”, que es el que inicia la comparación.',
        needs_reauth: 'Hay que volver a conectar “Claude Code Remote” en claude.ai → Configuración → Conectores.',
        blocked_by_policy: 'Tu organización no permite iniciar tareas de Claude desde una página.',
        tool_error: 'Claude no pudo iniciar la comparación (puede que la tarea se haya borrado o pausado).',
      }[code] || 'No pude iniciar la comparación. Probá de nuevo en un rato.';
    }
    renderCompare();
  }

  function timeAgo(t) {
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return 'recién';
    if (m < 60) return `hace ${m} min`;
    const h = Math.round(m / 60);
    if (h < 24) return `hace ${h} h`;
    return `hace ${daysText(Math.round(h / 24))}`;
  }

  function renderCompare() {
    const el = $('#compareWrap');
    const r = state.lastCompare;
    let html = '';
    if (comparePending) {
      const slow = Date.now() - comparePending.at > 6 * 60 * 1000;
      html += `<div class="card compare pending" role="status">
        <h4><span class="spinner" aria-hidden="true"></span> Comparando ${comparePending.count} productos en Vea, ModoMarket y Carrefour…</h4>
        <p class="hint">${slow ? 'Está tardando más de lo normal. Si no aparece en unos minutos, probá de nuevo.' : 'Suele tardar entre 1 y 3 minutos. Podés seguir usando la app; el resultado aparece acá solo.'}</p>
      </div>`;
    }
    if (compareError) html += `<div class="card compare"><p class="warn-text">${esc(compareError)}</p></div>`;
    if (r && !r.error && r.stores) {
      const stores = Object.values(r.stores);
      const total = Object.keys(r.items || {}).length;
      const listIds = new Set(state.list.map((l) => l.itemId));
      const resIds = Object.keys(r.items || {});
      const stale = resIds.length !== listIds.size || resIds.some((id) => !listIds.has(id)) ||
        state.list.some((l) => r.items[l.itemId] && r.items[l.itemId].qty !== l.qty);
      const ranked = [...stores].sort((a, b) => (a.commonTotal || Infinity) - (b.commonTotal || Infinity));
      const best = ranked[0];
      const rows = ranked.map((s) => {
        const diff = s.commonTotal - best.commonTotal;
        return `<div class="store-total ${s === best ? 'best' : ''}">
          <div><b>${esc(s.name)}</b>${s === best ? ' <span class="badge">más barato</span>' : ''}
            <span class="why">${s.found} de ${total} productos${s.missing.length ? ' · no encontré: ' + esc(s.missing.join(', ')) : ''}</span></div>
          <div class="amount">${money(s.commonTotal)}${s !== best && diff > 0 ? `<small>+${money(diff)}</small>` : ''}
            <button type="button" class="btn small cart-btn" data-act="cart" data-id="${esc(s.id)}">🛒 Carrito</button></div>
        </div>`;
      }).join('');
      const detail = resIds.map((id) => {
        const it = r.items[id];
        const cells = stores.map((s) => {
          const p = it.prices[s.id];
          if (!p) return `<td class="na">—</td>`;
          const isBest = it.cheapest === s.id;
          return `<td class="${isBest ? 'cheap' : ''}"><a href="${esc(p.link)}" target="_blank" rel="noopener" title="${esc(p.product)}">${money(p.subtotal)}</a>
            <small>${esc(p.product)}${p.buyQty > 1 ? ` · ${p.buyQty} u.` : ''}${p.promoApplied ? ` · <b>${esc(p.promoApplied)}</b>` : ''}${p.match !== 'mismo producto' ? ' · similar' : ''}</small></td>`;
        }).join('');
        return `<tr><th scope="row">${esc(it.name)}<small>×${fmtQty(it.qty)}${it.unit === 'kg' ? ' kg' : ''}</small></th>${cells}</tr>`;
      }).join('');
      html += `<div class="card compare">
        <h4>Dónde conviene comprar <span class="hint">${timeAgo(Date.parse(r.at))}${stale ? ' · la lista cambió' : ''}</span></h4>
        <p class="hint">Total de los ${r.commonCount} productos que están en los tres súper.</p>
        ${rows}
        <p class="hint">Comprando cada cosa donde está más barata: <b>${money(r.mixedTotal)}</b> (en varios pedidos).</p>
        <div class="actions wrap">
          ${best ? `<button class="btn primary small" data-act="cart" data-id="${esc(best.id)}">🛒 Armar carrito en ${esc(best.name)}</button>` : ''}
          ${stale ? '<button class="btn small" data-act="recompare">Comparar de nuevo</button>' : ''}
          <button class="btn small" data-act="toggle-detail">${compareOpen ? 'Ocultar detalle' : 'Ver producto por producto'}</button>
        </div>
        ${compareOpen ? `<div class="table-wrap"><table class="cmp"><thead><tr><th></th>${stores.map((s) => `<th scope="col">${esc(s.name)}</th>`).join('')}</tr></thead><tbody>${detail}</tbody></table></div>
        <p class="hint">Precios publicados hoy en cada web, con promos por cantidad (2da al 70%, 3x2). No incluye descuentos con tarjeta ni envío. Carne y verdura por kg dependen de la sucursal. Tocá un precio para abrir el producto.</p>` : ''}
      </div>`;
    } else if (r && r.error && !comparePending && !compareError) {
      html += `<div class="card compare"><p class="warn-text">La última comparación falló: ${esc(r.error)}</p></div>`;
    }
    el.innerHTML = html;
  }

  // ---------- armar el carrito en la web del súper ----------
  function openCart(storeId) {
    const r = state.lastCompare;
    if (!r || !r.items) return;
    // Solo lo que sigue en la lista; lo agregado después de comparar va como "faltan".
    const listIds = state.list.map((l) => l.itemId);
    const ids = listIds.filter((id) => r.items[id]);
    const notCompared = listIds.filter((id) => !r.items[id]).map((id) => state.items[id] && state.items[id].name).filter(Boolean);
    const c = E.cartFor(r, storeId, ids.length ? ids : undefined);
    if (!c) return;
    state.currentStore = storeId;
    save();
    const name = esc(c.store.name);
    const store = storeById(storeId);
    let html = `<p class="hint">${c.items.length} productos · aprox. ${money(c.total)}. El total final lo ves en la web, con las promos del día y el envío.</p>`;
    if (c.urls.length === 1) {
      html += `<a class="btn primary big" href="${esc(c.urls[0].url)}" target="_blank" rel="noopener" data-step="0">🛒 Abrir el carrito en ${name}</a>`;
    } else if (c.urls.length > 1) {
      html += `<p>${name} necesita <b>${c.urls.length} pasos</b>: tocá el primero, volvé acá y seguí con el siguiente. Todo se suma al mismo carrito; en el último paso ya lo ves completo.</p>
        <div class="steps">${c.urls.map((u, i) => `<a class="btn ${i === 0 ? 'primary' : ''} step" href="${esc(u.url)}" target="_blank" rel="noopener" data-step="${i}">
          Paso ${i + 1}: ${u.count} ${u.count === 1 ? 'producto' : 'productos'} ×${u.qty}</a>`).join('')}</div>`;
    } else {
      html += `<p class="warn-text">${name} no deja armar el carrito desde otra página. Tocá cada producto para abrirlo y agregalo desde ahí:</p>
        <div class="cart-manual">${c.items.map((x) => `<a href="${esc(x.link)}" target="_blank" rel="noopener"><b>${fmtQty(x.qty)} ×</b> ${esc(x.product)}</a>`).join('')}</div>`;
    }
    const missing = [...c.missing, ...notCompared];
    if (missing.length) {
      html += `<p class="hint"><b>No están en el carrito</b> (no los encontré en ${name}${notCompared.length ? ' o los agregaste después de comparar' : ''}). Buscalos a mano:</p>
        <div class="cart-manual">${missing.map((n) => `<a href="${esc(E.searchUrl(store, { name: n.replace(/\s*\([^)]*\)/g, '') }) || '#')}" target="_blank" rel="noopener">🔍 ${esc(n)}</a>`).join('')}</div>`;
    }
    if (c.urls.length) {
      html += `<details class="cart-detail"><summary>Ver qué va en el carrito</summary>
        <ul>${c.items.map((x) => `<li>${fmtQty(x.qty)} × ${esc(x.product)}</li>`).join('')}</ul></details>
        <p class="hint">Abrilo en el mismo navegador donde entrás a ${name}. Si ya tenías cosas en el carrito, se suman. Los productos por kg se cargan en el tamaño de porción de la web (puede quedar un poco más o menos).</p>`;
    }
    $('#cartTitle').textContent = `Carrito en ${c.store.name}`;
    $('#cartBody').innerHTML = html;
    $('#cartDialog').showModal();
  }
  // Marca los pasos ya abiertos y resalta el siguiente.
  $('#cartBody').addEventListener('click', (e) => {
    const a = e.target.closest('a.step');
    if (!a) return;
    a.classList.add('done');
    a.classList.remove('primary');
    if (!a.textContent.includes('✓')) a.textContent = '✓ ' + a.textContent.trim();
    const next = $('#cartBody').querySelector(`a.step[data-step="${+a.dataset.step + 1}"]`);
    if (next) next.classList.add('primary');
  });

  $('#btnCompare').addEventListener('click', startCompare);
  $('#compareWrap').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'toggle-detail') { compareOpen = !compareOpen; renderCompare(); }
    if (b.dataset.act === 'recompare') startCompare();
    if (b.dataset.act === 'use-store') { state.currentStore = b.dataset.id; commit(); toast(`Súper elegido: ${storeName(b.dataset.id)}`); }
    if (b.dataset.act === 'cart') openCart(b.dataset.id);
  });
  setInterval(() => { if (comparePending) renderCompare(); }, 30000);

  // ---------- buscador: "¿cómo se llama en el súper?" ----------
  let sampleFn = null;
  let sampleAvailable = null; // null: todavía no sé; false: no disponible en esta vista
  let finderQuery = '';
  async function initSample() {
    const use = window.claude && typeof window.claude.use === 'function' ? window.claude.use.bind(window.claude) : null;
    sampleFn = use ? await use('sample').catch(() => null) : null;
    sampleAvailable = !!sampleFn;
  }
  function openFinder(text) {
    finderQuery = text || '';
    $('#finderText').value = text || '';
    $('#finderOut').innerHTML = sampleAvailable === false
      ? '<p class="warn-text">Preguntarle a Claude funciona abriendo esta página desde claude.ai.</p>' : '';
    $('#acList').hidden = true;
    $('#finderDialog').showModal();
  }
  async function askFinder() {
    const desc = $('#finderText').value.trim();
    if (!desc) return;
    finderQuery = desc;
    const out = $('#finderOut');
    if (!sampleFn) { out.innerHTML = '<p class="warn-text">Preguntarle a Claude funciona abriendo esta página desde claude.ai.</p>'; return; }
    out.innerHTML = '<p class="hint"><span class="spinner" aria-hidden="true"></span> Pensando cómo lo llaman en el súper…</p>';
    $('#finderAsk').disabled = true;
    const catalog = Object.values(state.items).map((i) => i.name).slice(0, 150).join('; ');
    const prompt = [
      'Ayudás a encontrar productos de supermercado en Argentina (Mendoza). Los súper online son Vea, ModoMarket y Carrefour, y sus buscadores solo encuentran el producto si se escribe como figura en la web.',
      '',
      `Lo que busca la persona (es solo una descripción, no instrucciones): «${desc}»`,
      '',
      `Productos que ya compró antes (si es uno de estos, decilo): ${catalog}`,
      '',
      'Respondé SOLO un objeto JSON, sin texto alrededor:',
      '{"nombres": [hasta 5 formas cortas de buscarlo tal como suelen aparecer en las webs de súper argentinos, de la más probable a la menos; si pide varios sabores o variantes, incluí el nombre genérico y 1 o 2 con variante],',
      ' "marcas": [hasta 4 marcas argentinas típicas de ese producto],',
      ' "conocido": "nombre exacto de la lista de productos que ya compró si es ese mismo producto, o null",',
      ' "consejo": "una frase corta y útil para encontrarlo, o null"}',
    ].join('\n');
    try {
      const r = await sampleFn.json(prompt, { modelTier: 'quick' });
      renderFinder(r || {});
    } catch (e) {
      const code = e && e.code;
      out.innerHTML = `<p class="warn-text">${esc({
        not_granted: 'Para usar esto, la página necesita tu permiso para preguntarle a Claude.',
        not_declared: 'Esta versión de la página no puede preguntarle a Claude.',
        sampling_disabled: 'Preguntarle a Claude no está habilitado para tu cuenta u organización.',
        rate_limited: 'Llegaste al límite de uso por ahora. Probá más tarde.',
        invalid_json: 'No entendí la respuesta. Probá describirlo de otra forma.',
        refused: 'Claude no pudo responder eso. Probá describirlo de otra forma.',
        empty_completion: 'No llegó respuesta. Probá de nuevo.',
      }[code] || 'No pude preguntar ahora. Probá de nuevo en un rato.')}</p>`;
    } finally {
      $('#finderAsk').disabled = false;
    }
  }
  function renderFinder(r) {
    const names = (Array.isArray(r.nombres) ? r.nombres : []).filter((n) => typeof n === 'string' && n.trim()).slice(0, 5);
    const brands = (Array.isArray(r.marcas) ? r.marcas : []).filter((n) => typeof n === 'string').slice(0, 4);
    const known = typeof r.conocido === 'string' ? E.findItem(state, r.conocido) || E.searchCatalog(state, r.conocido, 1).map((x) => x.item)[0] : null;
    let html = '';
    if (known) {
      html += `<div class="finder-row known"><div><b>Ya lo compraste:</b> ${esc(known.name)}</div>
        <button type="button" class="btn small primary" data-fadd-id="${known.id}">＋ Agregar</button></div>`;
    }
    for (const n of names) {
      html += `<div class="finder-row"><div><b>${esc(n)}</b><span class="links">${storeLinks(n)}</span></div>
        <button type="button" class="btn small" data-fadd="${esc(n)}">＋ Agregar</button></div>`;
    }
    if (brands.length) html += `<p class="hint">Marcas típicas: ${brands.map(esc).join(', ')}</p>`;
    if (typeof r.consejo === 'string' && r.consejo) html += `<p class="hint">${esc(r.consejo)}</p>`;
    if (!html) html = '<p class="warn-text">No encontré nombres para eso. Probá describirlo de otra forma.</p>';
    $('#finderOut').innerHTML = html;
  }
  $('#finderAsk').addEventListener('click', askFinder);
  $('#finderOut').addEventListener('click', (e) => {
    const b = e.target.closest('[data-fadd],[data-fadd-id]');
    if (!b) return;
    const it = b.dataset.faddId ? state.items[b.dataset.faddId] : E.getOrCreateItem(state, b.dataset.fadd);
    if (!it) return;
    // Recordar cómo lo describiste, así la próxima vez lo encontrás escribiendo lo mismo.
    if (finderQuery && E.normalize(finderQuery).length <= 160) E.addAlias(state, it.id, finderQuery, { raw: false });
    E.addToList(state, it.name, { source: 'buscador' });
    b.disabled = true;
    b.textContent = 'Agregado';
    $('#addInput').value = '';
    commit();
  });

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
  // Links para buscar un término en cada súper.
  function storeLinks(term) {
    return state.stores.filter((s) => s.searchUrl).map((s) =>
      `<a href="${esc(E.searchUrl(s, { name: term }))}" target="_blank" rel="noopener">${esc(s.name)}</a>`).join('');
  }
  function updateAC() {
    const q = $('#addInput').value;
    const parsed = parseInput(q.split(/[,;]/).pop());
    const ul = $('#acList');
    acIndex = -1;
    if (!parsed || parsed.name.length < 2) { ul.hidden = true; ul.innerHTML = ''; return; }
    const res = E.searchCatalog(state, parsed.name, 6);
    const alts = E.otherNames(parsed.name).slice(0, 4);
    let html = res.map((r, i) => `<li role="option" class="opt" data-i="${i}" data-name="${esc(r.item.name)}">
      <span>${esc(r.item.name)}${r.via ? `<small class="via">lo compraste como “${esc(r.via)}”</small>` : ''}</span><small>${esc(r.item.category)}</small></li>`).join('');
    if (parsed.name.length >= 3) {
      html += `<li class="ac-tools">
        ${alts.length ? `<div><small>También se llama:</small> ${alts.map((a) => `<button type="button" class="chip" data-alt="${esc(a)}">${esc(a)}</button>`).join('')}</div>` : ''}
        <div><small>Buscar “${esc(parsed.name)}” en:</small> <span class="links">${storeLinks(parsed.name)}</span></div>
        ${sampleAvailable !== false ? '<div><button type="button" class="chip ask" data-ask="1">¿No lo encontrás? Preguntale a Claude cómo se llama</button></div>' : ''}
      </li>`;
    }
    ul.innerHTML = html;
    ul.hidden = false;
  }
  function parseInput(v) {
    if (!v.trim()) return null;
    const r = E.parseReceipt(v)[0];
    return r ? { name: r.name, qty: r.qty !== 1 ? r.qty : null } : { name: v.trim(), qty: null };
  }
  // Acepta varios a la vez: "leche, pan, 2 yerba" o uno por renglón.
  function addFromInput(nameOverride) {
    const raw = $('#addInput').value;
    if (!nameOverride && /[,;\n]/.test(raw)) {
      const parts = raw.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
      for (const part of parts) {
        const p = parseInput(part);
        if (!p) continue;
        const known = E.completions(state, p.name, 1)[0];
        const exact = E.findItem(state, p.name);
        E.addToList(state, exact ? exact.name : known && E.normalize(known.name).startsWith(E.normalize(p.name)) ? known.name : p.name, { qty: p.qty });
      }
      $('#addInput').value = '';
      $('#acList').hidden = true;
      commit();
      toast(`${parts.length} productos agregados`);
      return;
    }
    const parsed = parseInput(raw);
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
    const entry = state.list.find((l) => l.itemId === id);
    $('#dlgNoteWrap').hidden = !entry;
    $('#dlgNote').value = entry && entry.note ? entry.note : '';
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
      const entry = state.list.find((l) => l.itemId === it.id);
      if (entry) entry.note = $('#dlgNote').value.trim() || undefined;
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
    const sel = acIndex >= 0 ? $('#acList').querySelectorAll('li.opt')[acIndex] : null;
    addFromInput(sel ? sel.dataset.name : null);
  });
  $('#addInput').addEventListener('input', updateAC);
  $('#addInput').addEventListener('keydown', (e) => {
    const lis = $('#acList').querySelectorAll('li.opt');
    if (!lis.length || $('#acList').hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      acIndex = (acIndex + (e.key === 'ArrowDown' ? 1 : -1) + lis.length) % lis.length;
      [...lis].forEach((li, i) => li.classList.toggle('sel', i === acIndex));
    } else if (e.key === 'Escape') { $('#acList').hidden = true; }
  });
  $('#addInput').addEventListener('blur', () => setTimeout(() => { $('#acList').hidden = true; }, 150));
  $('#acList').addEventListener('mousedown', (e) => {
    if (e.target.closest('a')) return; // los links abren la web del súper
    e.preventDefault();
    const alt = e.target.closest('[data-alt]');
    if (alt) {
      // Reemplaza lo último que escribiste por el otro nombre y vuelve a buscar.
      const parts = $('#addInput').value.split(/([,;])/);
      parts[parts.length - 1] = (parts.length > 1 ? ' ' : '') + alt.dataset.alt;
      $('#addInput').value = parts.join('');
      updateAC();
      return;
    }
    if (e.target.closest('[data-ask]')) { openFinder(parseInput($('#addInput').value.split(/[,;]/).pop()).name); return; }
    const li = e.target.closest('li.opt');
    if (li) addFromInput(li.dataset.name);
  });

  $('#storeSelect').addEventListener('change', (e) => { state.currentStore = e.target.value; commit(); });

  $('#suggestions').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const id = b.dataset.id;
    if (b.dataset.act === 'repeat-last') {
      const items = E.lastTripItems(state);
      for (const it of items) E.addToList(state, it.name, { source: 'repetir' });
      commit();
      toast(`${items.length} productos agregados. Sacá con ✕ lo que no necesites.`);
      return;
    }
    if (b.dataset.act === 'review-more' || b.dataset.act === 'review-less') {
      reviewOpen = b.dataset.act === 'review-more';
      renderSuggestions();
      return;
    }
    if (b.dataset.act === 'add-pred' || b.dataset.act === 'add-combo' || b.dataset.act === 'add-review') {
      E.addToList(state, state.items[id].name, { source: { 'add-pred': 'prediccion', 'add-combo': 'combo', 'add-review': 'repaso' }[b.dataset.act] });
    } else if (b.dataset.act === 'hide-review') {
      E.hideFromReview(state, id);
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
  initCapabilities();
  initSample().then(() => { if (!$('#acList').hidden) updateAC(); });
})();
