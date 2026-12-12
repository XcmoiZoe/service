/* Stackclever POS — runs in the browser (online/PWA) and inside the desktop .exe.
   All data stays on this device: a JSON file in the .exe, localStorage in the browser. */
(() => {
  'use strict';

  const APP_VERSION = '1.0.0';
  const KEY = 'stackclever.pos.v1';
  const SUPPORT_URL = 'https://www.messenger.com/t/168737504976524';
  const native = window.posNative || null;

  /* ---------- helpers ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const num = (v) => { const n = parseFloat(String(v).replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const peso = (n) => '₱' + r2(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtDT = (ts) => new Date(ts).toLocaleString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const fmtT = (ts) => new Date(ts).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  const dayKey = (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
  const rcptNo = (n) => 'R' + String(n).padStart(6, '0');

  /* ---------- storage ---------- */
  const defaults = () => ({
    settings: { storeName: 'My Store', address: '', contact: '', footer: 'Salamat po! Balik po kayo.', lowStock: 5 },
    items: [], sales: [], shift: null, shifts: [], seq: 0, version: 1,
  });

  function load() {
    let raw = null;
    try { raw = native ? native.load() : localStorage.getItem(KEY); } catch (e) { raw = null; }
    if (!raw) return defaults();
    try {
      const d = JSON.parse(raw);
      const base = defaults();
      return { ...base, ...d, settings: { ...base.settings, ...(d.settings || {}) } };
    } catch (e) {
      console.error('Corrupt data', e);
      return defaults();
    }
  }

  function save() {
    const json = JSON.stringify(db);
    try {
      if (native) native.save(json).catch(() => toast('Hindi na-save ang data. Subukan ulit.', true));
      else localStorage.setItem(KEY, json);
    } catch (e) {
      toast('Puno na ang storage ng browser. Mag-backup sa Settings.', true);
    }
  }

  let db = load();
  if (!native && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  /* ---------- UI state ---------- */
  const ui = {
    view: 'sell',
    q: '',
    itemQ: '',
    cart: [],                       // [{id, qty}]
    disc: { type: 'amt', value: 0 },
    cash: '',
    salesFilter: 'shift',
  };

  const itemById = (id) => db.items.find((i) => i.id === id);

  /* ---------- toast / modal ---------- */
  let toastTimer;
  function toast(msg, err) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (err ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = 'toast'; }, 2600);
  }

  let modalSubmit = null;
  function openModal(title, html, onSubmit) {
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = html;
    modalSubmit = onSubmit || null;
    $('#modal').hidden = false;
    const f = $('#modal-body input:not([type=hidden]), #modal-body button.btn-primary');
    if (f) setTimeout(() => { f.focus(); if (f.select) f.select(); }, 30);
  }
  function closeModal() { $('#modal').hidden = true; $('#modal-body').innerHTML = ''; modalSubmit = null; }

  function confirmBox(title, msg, yesLabel, onYes, danger) {
    openModal(title, `<p>${msg}</p>
      <form class="modal-actions" data-form="modal">
        <button type="button" class="btn" data-act="modal-close">Cancel</button>
        <button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}">${esc(yesLabel)}</button>
      </form>`, () => { closeModal(); onYes(); });
  }

  /* ---------- printing ---------- */
  function receiptHTML(s) {
    const st = db.settings;
    const lines = s.lines.map((l) => `
      <div class="it"><div>${esc(l.name)}</div>
      <div class="r"><span>&nbsp;${l.qty} x ${peso(l.price)}</span><span>${peso(l.qty * l.price)}</span></div></div>`).join('');
    const disc = s.discount && s.discount.amount > 0
      ? `<div class="r"><span>Discount${s.discount.type === 'pct' ? ' (' + s.discount.value + '%)' : ''}</span><span>-${peso(s.discount.amount)}</span></div>` : '';
    return `<div class="receipt">
      <div class="c b big">${esc(st.storeName)}</div>
      ${st.address ? `<div class="c sm">${esc(st.address)}</div>` : ''}
      ${st.contact ? `<div class="c sm">${esc(st.contact)}</div>` : ''}
      <hr>
      <div class="r sm"><span>${rcptNo(s.no)}</span><span>${fmtDT(s.at)}</span></div>
      ${s.voided ? '<div class="c b">*** VOIDED ***</div>' : ''}
      <hr>${lines}<hr>
      <div class="r"><span>Subtotal</span><span>${peso(s.subtotal)}</span></div>
      ${disc}
      <div class="r b big"><span>TOTAL</span><span>${peso(s.total)}</span></div>
      <div class="r"><span>Cash</span><span>${peso(s.paid)}</span></div>
      <div class="r"><span>Change</span><span>${peso(s.change)}</span></div>
      <hr>
      <div class="c sm">${esc(st.footer)}</div>
      <div class="c sm">This is not an official receipt.</div>
    </div>`;
  }

  function shiftReportHTML(sh) {
    const st = db.settings;
    const row = (a, b) => `<div class="r"><span>${a}</span><span>${b}</span></div>`;
    return `<div class="receipt">
      <div class="c b big">${esc(st.storeName)}</div>
      <div class="c b">CASH DRAWER REPORT</div><hr>
      ${row('Opened', fmtDT(sh.openedAt))}
      ${row('Closed', sh.closedAt ? fmtDT(sh.closedAt) : 'OPEN')}
      <hr>
      ${row('Opening cash', peso(sh.openingCash))}
      ${row('Sales (' + sh.count + ')', peso(sh.gross))}
      ${row('Discounts', '-' + peso(sh.discounts))}
      ${row('Net sales', peso(sh.net))}
      ${row('Cash out', '-' + peso(sh.cashOut))}
      <hr>
      <div class="r b">${'<span>Expected closing</span><span>' + peso(sh.expected) + '</span>'}</div>
      ${sh.counted != null ? row('Counted cash', peso(sh.counted)) + row(sh.diff >= 0 ? 'Over' : 'Short', peso(Math.abs(sh.diff))) : ''}
      ${sh.cashOuts && sh.cashOuts.length ? '<hr><div class="b">Cash out details</div>' + sh.cashOuts.map((c) => row(esc(c.note || '—'), peso(c.amount))).join('') : ''}
    </div>`;
  }

  function printHTML(html) {
    $('#print-area').innerHTML = html;
    setTimeout(() => window.print(), 50);
  }

  async function savePDF(html, filename) {
    $('#print-area').innerHTML = html;
    if (native && native.savePDF) {
      try {
        const ok = await native.savePDF(filename);
        if (ok) toast('Na-save ang PDF.');
      } catch (e) { toast('Hindi ma-save ang PDF.', true); }
    } else {
      toast('Piliin ang "Save as PDF" sa printer list.');
      setTimeout(() => window.print(), 300);
    }
  }

  /* ---------- shift math ---------- */
  function shiftSummary(sh) {
    const sales = db.sales.filter((s) => s.shiftId === sh.id && !s.voided);
    const gross = r2(sales.reduce((a, s) => a + s.subtotal, 0));
    const discounts = r2(sales.reduce((a, s) => a + (s.discount ? s.discount.amount : 0), 0));
    const net = r2(sales.reduce((a, s) => a + s.total, 0));
    const cashOut = r2((sh.cashOuts || []).reduce((a, c) => a + c.amount, 0));
    const expected = r2(sh.openingCash + net - cashOut);
    return { count: sales.length, gross, discounts, net, cashOut, expected };
  }

  /* ---------- cart math ---------- */
  function cartTotals() {
    const subtotal = r2(ui.cart.reduce((a, c) => { const it = itemById(c.id); return a + (it ? it.price * c.qty : 0); }, 0));
    const v = Math.max(0, num(ui.disc.value));
    let discount = ui.disc.type === 'pct' ? subtotal * Math.min(v, 100) / 100 : Math.min(v, subtotal);
    discount = r2(discount);
    const total = r2(subtotal - discount);
    const paid = ui.cash === '' ? null : r2(num(ui.cash));
    const change = paid == null ? null : r2(paid - total);
    return { subtotal, discount, total, paid, change };
  }

  /* ---------- views ---------- */
  function render() {
    document.querySelectorAll('.nav').forEach((b) => b.classList.toggle('active', b.dataset.view === ui.view));
    const main = $('#main');
    if (ui.view === 'sell') { main.innerHTML = viewSell(); renderGrid(); renderLines(); renderTotals(); }
    else if (ui.view === 'items') { main.innerHTML = viewItems(); renderItemRows(); }
    else if (ui.view === 'drawer') main.innerHTML = viewDrawer();
    else if (ui.view === 'sales') main.innerHTML = viewSales();
    else if (ui.view === 'settings') main.innerHTML = viewSettings();
  }

  /* --- Sell --- */
  function viewSell() {
    const banner = db.shift ? '' : `<div class="banner"><span>Wala pang bukas na cash drawer. Ilagay muna ang opening cash bago magbenta.</span>
      <button class="btn btn-sm btn-primary" data-act="open-shift">Open drawer</button></div>`;
    const d = ui.disc;
    return `<div class="sell">
      <section class="catalog">
        ${banner}
        <div class="searchbar"><input id="q" type="search" placeholder="Hanapin ang item o i-scan ang barcode… (F2)" value="${esc(ui.q)}" autocomplete="off"></div>
        <div id="grid" class="grid"></div>
      </section>
      <aside class="cart">
        <div class="cart-head"><h2>Order</h2><button class="link" data-act="cart-clear">Clear</button></div>
        <div id="lines" class="lines"></div>
        <div class="cart-foot">
          <div class="disc">
            <label for="disc">Discount</label>
            <div class="seg">
              <button type="button" data-act="disc-type" data-v="amt" class="${d.type === 'amt' ? 'on' : ''}">₱</button>
              <button type="button" data-act="disc-type" data-v="pct" class="${d.type === 'pct' ? 'on' : ''}">%</button>
            </div>
            <input id="disc" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0" value="${d.value ? esc(d.value) : ''}">
          </div>
          <div id="totals" class="totals"></div>
          <div><label for="cash">Cash received</label><input id="cash" type="number" min="0" step="0.01" inputmode="decimal" placeholder="Exact amount kung blangko" value="${esc(ui.cash)}"></div>
          <div id="quick" class="quick"></div>
          <div id="change"></div>
          <button class="btn btn-primary btn-lg" data-act="checkout">Complete sale</button>
        </div>
      </aside>
    </div>`;
  }

  function filteredItems(q) {
    q = q.trim().toLowerCase();
    const list = q ? db.items.filter((i) => i.name.toLowerCase().includes(q) || (i.sku || '').toLowerCase().includes(q)) : db.items.slice();
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  function renderGrid() {
    const g = $('#grid'); if (!g) return;
    if (!db.items.length) {
      g.innerHTML = `<div class="empty" style="grid-column:1/-1">Wala pang items. <button class="link" data-act="goto" data-v="items">Magdagdag sa Items</button></div>`;
      return;
    }
    const list = filteredItems(ui.q);
    if (!list.length) { g.innerHTML = `<div class="empty" style="grid-column:1/-1">Walang nahanap.</div>`; return; }
    const low = db.settings.lowStock;
    g.innerHTML = list.map((i) => {
      const inCart = (ui.cart.find((c) => c.id === i.id) || {}).qty || 0;
      const left = i.stock - inCart;
      const badge = i.stock <= 0 ? '<span class="badge out">Out of stock</span>'
        : i.stock <= low ? `<span class="badge low">${i.stock} left</span>` : `<span class="badge">${i.stock} stock</span>`;
      return `<button class="tile ${left <= 0 ? 'disabled' : ''}" data-act="add" data-id="${i.id}">
        <span class="t-name">${esc(i.name)}</span>${badge}<span class="t-price">${peso(i.price)}</span></button>`;
    }).join('');
  }

  function renderLines() {
    const el = $('#lines'); if (!el) return;
    ui.cart = ui.cart.filter((c) => itemById(c.id));
    if (!ui.cart.length) { el.innerHTML = '<div class="empty">I-tap ang item para idagdag.</div>'; return; }
    el.innerHTML = ui.cart.map((c) => {
      const it = itemById(c.id);
      return `<div class="line">
        <div><div class="l-name">${esc(it.name)}</div><div class="l-sub">${peso(it.price)} each</div></div>
        <div class="num"><b>${peso(it.price * c.qty)}</b></div>
        <div class="qty">
          <button type="button" data-act="qty-dec" data-id="${c.id}" aria-label="Bawasan">−</button>
          <input type="number" min="1" step="1" value="${c.qty}" data-qty="${c.id}" aria-label="Quantity">
          <button type="button" data-act="qty-inc" data-id="${c.id}" aria-label="Dagdagan">+</button>
        </div>
        <div class="num"><button class="icon-btn" data-act="qty-del" data-id="${c.id}" aria-label="Alisin">🗑</button></div>
      </div>`;
    }).join('');
  }

  function renderTotals() {
    const t = cartTotals();
    const el = $('#totals'); if (!el) return;
    el.innerHTML = `<div><span>Subtotal</span><span class="num">${peso(t.subtotal)}</span></div>
      ${t.discount > 0 ? `<div class="disc-amt"><span>Discount</span><span class="num">-${peso(t.discount)}</span></div>` : ''}
      <div class="grand"><span>Total</span><span class="num">${peso(t.total)}</span></div>`;
    const quick = [t.total, 20, 50, 100, 200, 500, 1000].filter((v, i, a) => v > 0 && (i === 0 || v > t.total) && a.indexOf(v) === i).slice(0, 5);
    $('#quick').innerHTML = t.total > 0 ? quick.map((v, i) => `<button type="button" class="btn btn-sm" data-act="cash" data-v="${v}">${i === 0 ? 'Exact' : peso(v).replace('.00', '')}</button>`).join('') : '';
    const ch = $('#change');
    if (t.paid == null || t.total <= 0) ch.innerHTML = '';
    else ch.innerHTML = `<div class="change ${t.change < 0 ? 'short' : ''}"><span>${t.change < 0 ? 'Kulang' : 'Sukli'}</span><span class="num">${peso(Math.abs(t.change))}</span></div>`;
  }

  function addToCart(id) {
    const it = itemById(id); if (!it) return;
    const line = ui.cart.find((c) => c.id === id);
    const qty = (line ? line.qty : 0) + 1;
    if (qty > it.stock) { toast(`${it.name}: ${it.stock} na lang ang stock.`, true); return; }
    if (line) line.qty = qty; else ui.cart.push({ id, qty: 1 });
    renderGrid(); renderLines(); renderTotals();
  }

  function setQty(id, qty) {
    const it = itemById(id); const line = ui.cart.find((c) => c.id === id);
    if (!it || !line) return;
    qty = Math.floor(qty);
    if (qty <= 0) ui.cart = ui.cart.filter((c) => c.id !== id);
    else if (qty > it.stock) { toast(`${it.name}: ${it.stock} na lang ang stock.`, true); line.qty = Math.max(1, it.stock); }
    else line.qty = qty;
    renderGrid(); renderLines(); renderTotals();
  }

  function clearCart() {
    ui.cart = []; ui.disc = { type: ui.disc.type, value: 0 }; ui.cash = '';
  }

  function checkout() {
    if (!ui.cart.length) { toast('Walang laman ang order.', true); return; }
    if (!db.shift) { openShiftModal(() => checkout()); return; }
    for (const c of ui.cart) {
      const it = itemById(c.id);
      if (c.qty > it.stock) { toast(`${it.name}: ${it.stock} na lang ang stock.`, true); return; }
    }
    const t = cartTotals();
    const paid = t.paid == null ? t.total : t.paid;
    if (paid < t.total) { toast(`Kulang ng ${peso(t.total - paid)} ang bayad.`, true); $('#cash') && $('#cash').focus(); return; }

    const sale = {
      id: uid(), no: ++db.seq, at: Date.now(), shiftId: db.shift.id,
      lines: ui.cart.map((c) => { const it = itemById(c.id); return { itemId: it.id, name: it.name, price: it.price, qty: c.qty }; }),
      subtotal: t.subtotal,
      discount: { type: ui.disc.type, value: num(ui.disc.value), amount: t.discount },
      total: t.total, paid: r2(paid), change: r2(paid - t.total), voided: false,
    };
    sale.lines.forEach((l) => { const it = itemById(l.itemId); it.stock = r2(it.stock - l.qty); });
    db.sales.push(sale);
    save();
    clearCart();
    render();
    showReceipt(sale, true);
  }

  function showReceipt(sale, fresh) {
    openModal(fresh ? 'Tapos na ang benta ✓' : 'Receipt ' + rcptNo(sale.no), `
      ${fresh ? `<p style="text-align:center;font-size:18px;margin:0 0 12px">Sukli: <b>${peso(sale.change)}</b></p>` : ''}
      ${receiptHTML(sale)}
      <div class="modal-actions">
        <button class="btn" data-act="rc-pdf" data-id="${sale.id}">Save PDF</button>
        <button class="btn" data-act="rc-print" data-id="${sale.id}">Print</button>
        <button class="btn btn-primary" data-act="modal-close">${fresh ? 'Next customer' : 'Close'}</button>
      </div>`);
  }

  /* --- Items --- */
  function viewItems() {
    const low = db.items.filter((i) => i.stock <= db.settings.lowStock).length;
    return `<div class="page-head">
        <div><h1>Items &amp; Inventory</h1><div class="muted">${db.items.length} items${low ? ` · <span class="badge low">${low} mababa ang stock</span>` : ''}</div></div>
        <div class="row" style="flex:0 1 460px">
          <input id="itemq" type="search" placeholder="Search items…" value="${esc(ui.itemQ)}">
          <button class="btn btn-primary" style="flex:0 0 auto" data-act="item-new">+ Add item</button>
        </div>
      </div>
      <div class="card table-wrap" style="padding:0">
        <table><thead><tr><th>Item</th><th>Barcode / SKU</th><th class="num">Price</th><th class="num">Stock</th><th></th></tr></thead>
        <tbody id="item-rows"></tbody></table>
      </div>`;
  }

  function renderItemRows() {
    const tb = $('#item-rows'); if (!tb) return;
    const list = filteredItems(ui.itemQ);
    if (!list.length) { tb.innerHTML = `<tr><td colspan="5" class="empty">${db.items.length ? 'Walang nahanap.' : 'Wala pang items. I-click ang “+ Add item”.'}</td></tr>`; return; }
    const low = db.settings.lowStock;
    tb.innerHTML = list.map((i) => `<tr>
      <td><b>${esc(i.name)}</b></td>
      <td class="muted">${esc(i.sku || '—')}</td>
      <td class="num">${peso(i.price)}</td>
      <td class="num">${i.stock <= 0 ? `<span class="badge out">${i.stock}</span>` : i.stock <= low ? `<span class="badge low">${i.stock}</span>` : i.stock}</td>
      <td><div class="actions">
        <button class="btn btn-sm" data-act="item-restock" data-id="${i.id}">+ Stock</button>
        <button class="btn btn-sm" data-act="item-edit" data-id="${i.id}">Edit</button>
        <button class="btn btn-sm btn-ghost-danger" data-act="item-del" data-id="${i.id}">Delete</button>
      </div></td></tr>`).join('');
  }

  function itemModal(it) {
    const isNew = !it;
    it = it || { name: '', sku: '', price: '', stock: '' };
    openModal(isNew ? 'Add item' : 'Edit item', `<form data-form="modal">
      <div class="field"><label for="f-name">Name</label><input id="f-name" name="name" type="text" required maxlength="80" value="${esc(it.name)}"></div>
      <div class="field"><label for="f-sku">Barcode / SKU <span class="muted">(optional)</span></label><input id="f-sku" name="sku" type="text" maxlength="40" value="${esc(it.sku)}"></div>
      <div class="row">
        <div class="field"><label for="f-price">Price (₱)</label><input id="f-price" name="price" type="number" min="0" step="0.01" required value="${esc(it.price)}"></div>
        <div class="field"><label for="f-stock">${isNew ? 'Starting stock' : 'Stock on hand'}</label><input id="f-stock" name="stock" type="number" step="1" required value="${esc(it.stock)}"></div>
      </div>
      <div class="modal-actions"><button type="button" class="btn" data-act="modal-close">Cancel</button><button type="submit" class="btn btn-primary">Save</button></div>
    </form>`, (fd) => {
      const name = String(fd.get('name')).trim();
      const sku = String(fd.get('sku')).trim();
      if (!name) return toast('Lagyan ng pangalan.', true);
      if (sku && db.items.some((x) => x.sku === sku && x.id !== it.id)) return toast('May item na may ganyang barcode.', true);
      const data = { name, sku, price: r2(num(fd.get('price'))), stock: Math.floor(num(fd.get('stock'))) };
      if (isNew) db.items.push({ id: uid(), ...data, createdAt: Date.now() });
      else Object.assign(itemById(it.id), data);
      save(); closeModal(); render(); toast(isNew ? 'Naidagdag ang item.' : 'Na-update ang item.');
    });
  }

  function restockModal(it) {
    openModal('Add stock', `<form data-form="modal">
      <p><b>${esc(it.name)}</b> — kasalukuyang stock: <b>${it.stock}</b></p>
      <div class="field"><label for="f-add">Ilan ang idadagdag?</label><input id="f-add" name="add" type="number" step="1" min="1" required></div>
      <div class="modal-actions"><button type="button" class="btn" data-act="modal-close">Cancel</button><button type="submit" class="btn btn-primary">Add stock</button></div>
    </form>`, (fd) => {
      const n = Math.floor(num(fd.get('add')));
      if (n <= 0) return toast('Maglagay ng bilang na higit sa 0.', true);
      it.stock += n; save(); closeModal(); render(); toast(`+${n} stock sa ${it.name}.`);
    });
  }

  /* --- Cash drawer --- */
  function openShiftModal(after) {
    const last = db.shifts[db.shifts.length - 1];
    openModal('Open cash drawer', `<form data-form="modal">
      <div class="field"><label for="f-open">Opening cash (₱)</label>
      <input id="f-open" name="open" type="number" min="0" step="0.01" required value="${last && last.counted != null ? last.counted : ''}" placeholder="Hal. 1000"></div>
      <p class="muted" style="font-size:13px">Ito ang perang nasa kaha bago magsimula. Dito magsisimula ang compute ng closing balance.</p>
      <div class="modal-actions"><button type="button" class="btn" data-act="modal-close">Cancel</button><button type="submit" class="btn btn-primary">Open drawer</button></div>
    </form>`, (fd) => {
      db.shift = { id: uid(), openedAt: Date.now(), openingCash: r2(num(fd.get('open'))), cashOuts: [] };
      save(); closeModal(); render(); toast('Bukas na ang cash drawer.');
      if (after) after();
    });
  }

  function viewDrawer() {
    let top;
    if (!db.shift) {
      top = `<div class="card" style="max-width:520px">
        <h2>Sarado ang cash drawer</h2>
        <p class="muted">Buksan ito sa simula ng araw. Ilagay ang opening cash at automatic nang ico-compute ang closing balance.</p>
        <button class="btn btn-primary" data-act="open-shift">Open drawer</button></div>`;
    } else {
      const sh = db.shift; const s = shiftSummary(sh);
      top = `<div class="stats">
          <div class="stat"><div class="s-label">Opening cash</div><div class="s-val">${peso(sh.openingCash)}</div></div>
          <div class="stat"><div class="s-label">Net sales (${s.count})</div><div class="s-val">${peso(s.net)}</div></div>
          <div class="stat"><div class="s-label">Discounts</div><div class="s-val">${peso(s.discounts)}</div></div>
          <div class="stat"><div class="s-label">Cash out</div><div class="s-val">${peso(s.cashOut)}</div></div>
          <div class="stat hl"><div class="s-label">Expected closing</div><div class="s-val">${peso(s.expected)}</div></div>
        </div>
        <div class="two-col">
          <div class="card">
            <h2>Cash out / Gastos</h2>
            <p class="muted" style="font-size:13px">Perang kinuha sa kaha (hal. pambili ng yelo, bayad sa delivery).</p>
            <form data-form="cashout" class="row" style="align-items:flex-end;margin-bottom:12px">
              <div><label for="co-amt">Amount</label><input id="co-amt" name="amt" type="number" min="0.01" step="0.01" required></div>
              <div><label for="co-note">Note</label><input id="co-note" name="note" type="text" maxlength="60"></div>
              <button class="btn" style="flex:0 0 auto">Add</button>
            </form>
            ${sh.cashOuts.length ? `<table><tbody>${sh.cashOuts.map((c, i) => `<tr><td>${fmtT(c.at)}</td><td>${esc(c.note || '—')}</td><td class="num">${peso(c.amount)}</td><td class="num"><button class="icon-btn" data-act="co-del" data-i="${i}" aria-label="Remove">✕</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted">Wala pa.</p>'}
          </div>
          <div class="card">
            <h2>Close drawer</h2>
            <p class="muted" style="font-size:13px">Bukas mula ${fmtDT(sh.openedAt)}. Bilangin ang pera sa kaha at ilagay dito.</p>
            <form data-form="close">
              <div class="field"><label for="counted">Actual cash counted (₱)</label><input id="counted" name="counted" type="number" min="0" step="0.01" placeholder="${r2(s.expected)}"></div>
              <div id="diff" class="change" style="margin-bottom:12px"></div>
              <div class="row"><button type="button" class="btn" data-act="shift-print">Print X-report</button><button class="btn btn-primary">Close drawer</button></div>
            </form>
          </div>
        </div>`;
    }
    const hist = db.shifts.slice().reverse().slice(0, 60);
    return `<div class="page-head"><h1>Cash drawer</h1></div>${top}
      <div class="card table-wrap" style="margin-top:16px;padding:0">
        <div style="padding:14px 16px"><h2>Closed drawers</h2></div>
        <table><thead><tr><th>Opened</th><th>Closed</th><th class="num">Opening</th><th class="num">Net sales</th><th class="num">Expected</th><th class="num">Counted</th><th class="num">Over/Short</th><th></th></tr></thead>
        <tbody>${hist.length ? hist.map((h) => `<tr>
          <td>${fmtDT(h.openedAt)}</td><td>${fmtDT(h.closedAt)}</td>
          <td class="num">${peso(h.openingCash)}</td><td class="num">${peso(h.net)}</td><td class="num">${peso(h.expected)}</td>
          <td class="num">${h.counted == null ? '—' : peso(h.counted)}</td>
          <td class="num ${h.diff < 0 ? 'diff-neg' : h.diff > 0 ? 'diff-pos' : ''}">${h.counted == null ? '—' : (h.diff < 0 ? '-' : h.diff > 0 ? '+' : '') + peso(Math.abs(h.diff))}</td>
          <td><div class="actions"><button class="btn btn-sm" data-act="hist-print" data-id="${h.id}">Print</button><button class="btn btn-sm" data-act="hist-pdf" data-id="${h.id}">PDF</button></div></td>
        </tr>`).join('') : '<tr><td colspan="8" class="empty">Wala pa.</td></tr>'}</tbody></table>
      </div>`;
  }

  function updateDiff() {
    const el = $('#diff'); const inp = $('#counted'); if (!el || !inp || !db.shift) return;
    if (inp.value === '') { el.innerHTML = ''; el.className = 'change'; return; }
    const d = r2(num(inp.value) - shiftSummary(db.shift).expected);
    el.className = 'change ' + (d < 0 ? 'short' : '');
    el.innerHTML = `<span>${d < 0 ? 'Short (kulang)' : d > 0 ? 'Over (sobra)' : 'Balanced ✓'}</span><span class="num">${peso(Math.abs(d))}</span>`;
  }

  function closeShift(counted) {
    const sh = db.shift; const s = shiftSummary(sh);
    const c = counted === '' ? null : r2(num(counted));
    const rec = { ...sh, ...s, closedAt: Date.now(), counted: c, diff: c == null ? 0 : r2(c - s.expected) };
    confirmBox('Close drawer?', `Expected closing: <b>${peso(s.expected)}</b>${c != null ? `<br>Counted: <b>${peso(c)}</b> (${rec.diff < 0 ? 'short' : rec.diff > 0 ? 'over' : 'balanced'} ${peso(Math.abs(rec.diff))})` : ''}`, 'Close drawer', () => {
      db.shifts.push(rec); db.shift = null; save(); render();
      openModal('Drawer closed ✓', `${shiftReportHTML(rec)}
        <div class="modal-actions"><button class="btn" data-act="hist-pdf" data-id="${rec.id}">Save PDF</button><button class="btn" data-act="hist-print" data-id="${rec.id}">Print</button><button class="btn btn-primary" data-act="modal-close">Done</button></div>`);
    });
  }

  /* --- Sales --- */
  function viewSales() {
    const f = ui.salesFilter;
    const today = dayKey(Date.now());
    let list = db.sales;
    if (f === 'shift') list = db.shift ? list.filter((s) => s.shiftId === db.shift.id) : [];
    else if (f === 'today') list = list.filter((s) => dayKey(s.at) === today);
    const valid = list.filter((s) => !s.voided);
    const total = r2(valid.reduce((a, s) => a + s.total, 0));
    const disc = r2(valid.reduce((a, s) => a + (s.discount ? s.discount.amount : 0), 0));
    const qty = valid.reduce((a, s) => a + s.lines.reduce((b, l) => b + l.qty, 0), 0);
    const shown = list.slice().reverse().slice(0, 300);
    const fb = (v, l) => `<button class="btn btn-sm ${f === v ? 'on' : ''}" data-act="sales-filter" data-v="${v}">${l}</button>`;
    return `<div class="page-head"><h1>Sales</h1><div class="filters">${fb('shift', 'Current drawer')}${fb('today', 'Today')}${fb('all', 'All')}</div></div>
      <div class="stats">
        <div class="stat"><div class="s-label">Transactions</div><div class="s-val">${valid.length}</div></div>
        <div class="stat"><div class="s-label">Items sold</div><div class="s-val">${qty}</div></div>
        <div class="stat"><div class="s-label">Discounts</div><div class="s-val">${peso(disc)}</div></div>
        <div class="stat hl"><div class="s-label">Total sales</div><div class="s-val">${peso(total)}</div></div>
      </div>
      <div class="card table-wrap" style="padding:0">
        <table><thead><tr><th>Receipt</th><th>Date</th><th>Items</th><th class="num">Discount</th><th class="num">Total</th><th></th></tr></thead>
        <tbody>${shown.length ? shown.map((s) => `<tr class="${s.voided ? 'is-void' : ''}">
          <td><b>${rcptNo(s.no)}</b> ${s.voided ? '<span class="badge void">Void</span>' : ''}</td>
          <td>${fmtDT(s.at)}</td>
          <td>${esc(s.lines.map((l) => l.qty + '× ' + l.name).join(', ')).slice(0, 80)}</td>
          <td class="num">${s.discount && s.discount.amount ? peso(s.discount.amount) : '—'}</td>
          <td class="num"><b>${peso(s.total)}</b></td>
          <td><div class="actions">
            <button class="btn btn-sm" data-act="sale-view" data-id="${s.id}">View</button>
            ${!s.voided && db.shift && s.shiftId === db.shift.id ? `<button class="btn btn-sm btn-ghost-danger" data-act="sale-void" data-id="${s.id}">Void</button>` : ''}
          </div></td></tr>`).join('') : `<tr><td colspan="6" class="empty">${f === 'shift' && !db.shift ? 'Sarado ang cash drawer.' : 'Wala pang benta.'}</td></tr>`}</tbody></table>
      </div>`;
  }

  function voidSale(s) {
    confirmBox('Void sale?', `I-void ang <b>${rcptNo(s.no)}</b> (${peso(s.total)})? Ibabalik ang stock ng mga item.`, 'Void sale', () => {
      s.voided = true; s.voidedAt = Date.now();
      s.lines.forEach((l) => { const it = itemById(l.itemId); if (it) it.stock = r2(it.stock + l.qty); });
      save(); render(); toast('Na-void ang benta.');
    }, true);
  }

  /* --- Settings --- */
  function viewSettings() {
    const st = db.settings;
    return `<div class="page-head"><h1>Settings</h1></div>
      <div class="two-col">
        <div>
          <div class="card">
            <h2 style="margin-bottom:12px">Store &amp; receipt</h2>
            <form data-form="settings">
              <div class="field"><label for="s-name">Store name</label><input id="s-name" name="storeName" type="text" maxlength="60" value="${esc(st.storeName)}"></div>
              <div class="field"><label for="s-addr">Address</label><input id="s-addr" name="address" type="text" maxlength="120" value="${esc(st.address)}"></div>
              <div class="field"><label for="s-contact">Contact no.</label><input id="s-contact" name="contact" type="text" maxlength="60" value="${esc(st.contact)}"></div>
              <div class="field"><label for="s-foot">Receipt footer</label><input id="s-foot" name="footer" type="text" maxlength="120" value="${esc(st.footer)}"></div>
              <div class="field"><label for="s-low">Low-stock warning at</label><input id="s-low" name="lowStock" type="number" min="0" step="1" value="${st.lowStock}"></div>
              <button class="btn btn-primary">Save settings</button>
            </form>
          </div>
        </div>
        <div>
          <div class="card">
            <h2>Backup</h2>
            <p class="muted" style="font-size:13px">Naka-save ang lahat ng data sa device na ito${native ? ' (kahit walang internet)' : ' (sa browser na ito)'}. Mag-backup paminsan-minsan para hindi mawala kung masira ang computer.</p>
            <div class="row"><button class="btn" data-act="backup">Download backup</button><button class="btn" data-act="restore">Restore backup</button></div>
            <input id="restore-file" type="file" accept=".json,application/json" hidden>
          </div>
          <div class="card">
            <h2>Support</h2>
            <p class="muted" style="font-size:13px">May tanong o error? Message lang direkta.</p>
            <button class="btn btn-primary" data-act="support">💬 Message support</button>
            <p class="muted" style="font-size:12px;margin-top:12px">Stackclever POS v${APP_VERSION} · one-time license · ${native ? 'Desktop app' : 'Web app'}</p>
          </div>
          <div class="card">
            <h2>Danger zone</h2>
            <p class="muted" style="font-size:13px">Burahin ang lahat ng items, sales at reports sa device na ito.</p>
            <button class="btn btn-ghost-danger" data-act="reset">Erase all data</button>
          </div>
        </div>
      </div>`;
  }

  function downloadBackup() {
    const blob = new Blob([JSON.stringify(db, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    const d = new Date();
    a.href = URL.createObjectURL(blob);
    a.download = `pos-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function restoreBackup(file) {
    const reader = new FileReader();
    reader.onload = () => {
      let d;
      try { d = JSON.parse(reader.result); } catch (e) { d = null; }
      if (!d || !Array.isArray(d.items) || !Array.isArray(d.sales)) { toast('Hindi valid na backup file.', true); return; }
      confirmBox('Restore backup?', `Papalitan ng backup ang kasalukuyang data (${d.items.length} items, ${d.sales.length} sales).`, 'Restore', () => {
        const base = defaults();
        db = { ...base, ...d, settings: { ...base.settings, ...(d.settings || {}) } };
        clearCart(); save(); render(); toast('Na-restore ang backup.');
      }, true);
    };
    reader.readAsText(file);
  }

  function openExternal(url) {
    if (native && native.openExternal) native.openExternal(url);
    else window.open(url, '_blank', 'noopener');
  }

  /* ---------- events ---------- */
  document.addEventListener('click', (e) => {
    const nav = e.target.closest('.nav');
    if (nav) { ui.view = nav.dataset.view; render(); if (ui.view === 'sell') focusSearch(); return; }
    if (e.target.id === 'modal') { closeModal(); return; }
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act; const id = b.dataset.id;
    switch (act) {
      case 'modal-close': closeModal(); break;
      case 'goto': ui.view = b.dataset.v; render(); break;
      case 'add': if (!b.classList.contains('disabled')) addToCart(id); else if (itemById(id)) toast(`${itemById(id).name}: wala nang stock.`, true); break;
      case 'qty-inc': setQty(id, ui.cart.find((c) => c.id === id).qty + 1); break;
      case 'qty-dec': setQty(id, ui.cart.find((c) => c.id === id).qty - 1); break;
      case 'qty-del': setQty(id, 0); break;
      case 'cart-clear': clearCart(); render(); break;
      case 'disc-type': ui.disc.type = b.dataset.v; document.querySelectorAll('[data-act=disc-type]').forEach((x) => x.classList.toggle('on', x === b)); renderTotals(); break;
      case 'cash': ui.cash = String(b.dataset.v); $('#cash').value = ui.cash; renderTotals(); break;
      case 'checkout': checkout(); break;
      case 'open-shift': openShiftModal(); break;
      case 'rc-print': printHTML(receiptHTML(db.sales.find((s) => s.id === id))); break;
      case 'rc-pdf': { const s = db.sales.find((x) => x.id === id); savePDF(receiptHTML(s), `receipt-${rcptNo(s.no)}.pdf`); break; }
      case 'item-new': itemModal(null); break;
      case 'item-edit': itemModal(itemById(id)); break;
      case 'item-restock': restockModal(itemById(id)); break;
      case 'item-del': {
        const it = itemById(id);
        confirmBox('Delete item?', `Buburahin ang <b>${esc(it.name)}</b>. Hindi maaapektuhan ang lumang sales.`, 'Delete', () => {
          db.items = db.items.filter((x) => x.id !== id); ui.cart = ui.cart.filter((c) => c.id !== id); save(); render();
        }, true);
        break;
      }
      case 'co-del': db.shift.cashOuts.splice(Number(b.dataset.i), 1); save(); render(); break;
      case 'shift-print': printHTML(shiftReportHTML({ ...db.shift, ...shiftSummary(db.shift), counted: null })); break;
      case 'hist-print': printHTML(shiftReportHTML(db.shifts.find((h) => h.id === id))); break;
      case 'hist-pdf': { const h = db.shifts.find((x) => x.id === id); savePDF(shiftReportHTML(h), `drawer-report-${dayKey(h.closedAt)}.pdf`); break; }
      case 'sales-filter': ui.salesFilter = b.dataset.v; render(); break;
      case 'sale-view': showReceipt(db.sales.find((s) => s.id === id), false); break;
      case 'sale-void': voidSale(db.sales.find((s) => s.id === id)); break;
      case 'backup': downloadBackup(); break;
      case 'restore': $('#restore-file').click(); break;
      case 'support': openExternal(SUPPORT_URL); break;
      case 'reset':
        confirmBox('Erase all data?', 'Buburahin ang <b>lahat</b> ng items, sales at reports. Mag-download muna ng backup kung kailangan.', 'Erase everything', () => {
          db = defaults(); clearCart(); save(); render(); toast('Nabura ang lahat ng data.');
        }, true);
        break;
    }
  });

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'q') { ui.q = t.value; renderGrid(); }
    else if (t.id === 'itemq') { ui.itemQ = t.value; renderItemRows(); }
    else if (t.id === 'disc') { ui.disc.value = t.value; renderTotals(); }
    else if (t.id === 'cash') { ui.cash = t.value; renderTotals(); }
    else if (t.id === 'counted') updateDiff();
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.qty) setQty(t.dataset.qty, num(t.value));
    else if (t.id === 'restore-file' && t.files[0]) { restoreBackup(t.files[0]); t.value = ''; }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#modal').hidden) { closeModal(); return; }
    if (e.key === 'F2') { e.preventDefault(); if (ui.view !== 'sell') { ui.view = 'sell'; render(); } focusSearch(); return; }
    // Enter in search: barcode scanners type the code then press Enter.
    if (e.key === 'Enter' && e.target.id === 'q') {
      e.preventDefault();
      const q = ui.q.trim().toLowerCase(); if (!q) return;
      const exact = db.items.find((i) => (i.sku || '').toLowerCase() === q) || db.items.find((i) => i.name.toLowerCase() === q);
      const list = filteredItems(q);
      const pick = exact || (list.length === 1 ? list[0] : null);
      if (pick) { addToCart(pick.id); ui.q = ''; e.target.value = ''; renderGrid(); }
      else toast(list.length ? 'Maraming tugma — i-tap ang tamang item.' : 'Walang nahanap.', !list.length);
    }
    if (e.key === 'Enter' && (e.target.id === 'cash' || e.target.id === 'disc')) { e.preventDefault(); checkout(); }
  });

  document.addEventListener('submit', (e) => {
    const f = e.target; const kind = f.dataset.form; if (!kind) return;
    e.preventDefault();
    const fd = new FormData(f);
    if (kind === 'modal' && modalSubmit) modalSubmit(fd);
    else if (kind === 'cashout') {
      const amt = r2(num(fd.get('amt')));
      if (amt <= 0) return;
      db.shift.cashOuts.push({ amount: amt, note: String(fd.get('note')).trim(), at: Date.now() });
      save(); render(); toast('Naitala ang cash out.');
    } else if (kind === 'close') closeShift(String(fd.get('counted')));
    else if (kind === 'settings') {
      const st = db.settings;
      st.storeName = String(fd.get('storeName')).trim() || 'My Store';
      st.address = String(fd.get('address')).trim();
      st.contact = String(fd.get('contact')).trim();
      st.footer = String(fd.get('footer')).trim();
      st.lowStock = Math.max(0, Math.floor(num(fd.get('lowStock'))));
      save(); toast('Na-save ang settings.');
    }
  });

  function focusSearch() { const q = $('#q'); if (q) q.focus(); }

  /* ---------- online / offline ---------- */
  function updateNet() {
    const el = $('#net');
    el.className = 'net ' + (navigator.onLine ? 'on' : 'off');
    el.textContent = navigator.onLine ? '● Online' : '● Offline';
  }
  window.addEventListener('online', updateNet);
  window.addEventListener('offline', updateNet);

  // Browser keeps working offline via the service worker (not needed inside the .exe).
  if (!native && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // Keep tabs in sync if the web version is open twice.
  window.addEventListener('storage', (e) => { if (e.key === KEY && !native) { db = load(); render(); } });

  updateNet();
  render();
  focusSearch();
})();
