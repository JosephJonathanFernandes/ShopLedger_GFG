var allProducts = [];
var ordersPage = 1;
var ordersPages = 1;
var ORDERS_LIMIT = 25;
var cartQuantities = {}; // productId -> qty
var activeCategory = 'all';
var customersList = [];

function get(url, cb) {
  var x = new XMLHttpRequest();
  x.open('GET', url);
  withPin(x);
  x.onload = function () {
    try {
      cb(JSON.parse(x.responseText), x.status);
    } catch (e) {
      cb(null, x.status);
    }
  };
  x.send();
}

function withPin(x) {
  var pin = null;
  try { pin = sessionStorage.getItem('shopledger-pin'); } catch (e) {}
  if (pin) x.setRequestHeader('x-shop-pin', pin);
}

function post(url, data, cb) {
  var x = new XMLHttpRequest();
  x.open('POST', url);
  x.setRequestHeader('Content-Type', 'application/json');
  withPin(x);
  x.onload = function () {
    var parsed = {};
    try {
      parsed = JSON.parse(x.responseText);
    } catch (e) {
      parsed = { error: x.responseText || 'Request failed' };
    }
    cb(x.status, parsed);
  };
  x.send(JSON.stringify(data));
}

function put(url, data, cb) {
  var x = new XMLHttpRequest();
  x.open('PUT', url);
  x.setRequestHeader('Content-Type', 'application/json');
  withPin(x);
  x.onload = function () {
    var parsed = {};
    try { parsed = JSON.parse(x.responseText); } catch (e) { parsed = { error: x.responseText || 'Request failed' }; }
    cb(x.status, parsed);
  };
  x.send(JSON.stringify(data));
}

var WEIGHT_UNITS = ['kg', 'g', 'gm', 'gram', 'grams', 'litre', 'liter', 'litres', 'liters', 'l', 'ml'];
function isWeightUnit(u) { return WEIGHT_UNITS.indexOf(String(u || '').toLowerCase()) !== -1; }

function fmtMoney(n) {
  var val = Number(n || 0);
  return (val < 0 ? '-' : '') + '₹' + Math.abs(val).toFixed(2);
}

function loadDashboardSummary() {
  get('/api/reports/dashboard', function (data) {
    if (!data || !data.summary) return;
    var upd = document.getElementById('dash-updated');
    if (upd) upd.textContent = 'Updated ' + new Date().toLocaleTimeString();
    var s = data.summary;

    document.getElementById('kpi-revenue').textContent = fmtMoney(s.grossRevenue);
    document.getElementById('kpi-tax').textContent =
      'GST Collected: ' + fmtMoney(s.totalTaxCollected) + ' · Discounts: ' + fmtMoney(s.totalDiscountGiven);

    document.getElementById('kpi-orders').textContent = s.totalOrders + ' Orders';
    document.getElementById('kpi-orders-sub').textContent =
      s.activeOrdersCount + ' active · ' + s.pendingCount + ' pending · ' + s.cancelledCount + ' cancelled';

    document.getElementById('kpi-khata').textContent = fmtMoney(s.totalKhataReceivable);

    var inv = s.inventory || {};
    document.getElementById('kpi-stock').textContent = (inv.totalSkus || 0) + ' SKUs';
    document.getElementById('kpi-stock-sub').textContent =
      (inv.outOfStockCount || 0) + ' out of stock · ' + (inv.lowStockCount || 0) + ' low stock';

    document.getElementById('badge-orders').textContent = s.totalOrders;

    var alertBtn = document.getElementById('recon-alert-btn');
    var alertText = document.getElementById('recon-alert-text');
    var badgeAudit = document.getElementById('badge-audit');

    if (s.reconciliationMismatchCount > 0) {
      alertBtn.className = 'alert-chip';
      alertText.textContent = s.reconciliationMismatchCount + ' Invoice GST Mismatches (Δ ' + fmtMoney(s.reconciliationTotalDelta) + ')';
      badgeAudit.className = 'tab-badge warn';
      badgeAudit.textContent = s.reconciliationMismatchCount;
    } else {
      alertBtn.className = 'alert-chip ok';
      alertText.textContent = 'Invoices & Ledger Balanced';
      badgeAudit.className = 'tab-badge ok';
      badgeAudit.textContent = 'OK';
    }
  });
}

function renderCatalogTable() {
  var search = (document.getElementById('pos-search').value || '').toLowerCase().trim();
  var html = '';
  var sorted = allProducts.slice();
  var sortMode = document.getElementById('pos-sort') ? document.getElementById('pos-sort').value : 'default';
  if (sortMode === 'name') sorted.sort(function (a, b) { return a.name.localeCompare(b.name); });
  else if (sortMode === 'priceAsc') sorted.sort(function (a, b) { return Number(a.price) - Number(b.price); });
  else if (sortMode === 'priceDesc') sorted.sort(function (a, b) { return Number(b.price) - Number(a.price); });
  else if (sortMode === 'stockAsc') sorted.sort(function (a, b) { return Number(a.sellable != null ? a.sellable : a.stock) - Number(b.sellable != null ? b.sellable : b.stock); });

  for (var i = 0; i < sorted.length; i++) {
    var p = sorted[i];
    if (p.active === false) continue;
    if (activeCategory !== 'all' && p.category !== activeCategory) continue;
    if (search) {
      var match = p.name.toLowerCase().indexOf(search) !== -1 ||
        p.sku.toLowerCase().indexOf(search) !== -1 ||
        String(p.aliases || '').toLowerCase().indexOf(search) !== -1 ||
        String(p.hsn).indexOf(search) !== -1;
      if (!match) continue;
    }

    var sellable = p.sellable != null ? p.sellable : p.stock;
    var stockBadge = '';
    if (sellable <= 0) {
      stockBadge = '<span class="stock-pill out">Out of Stock (0)</span>';
    } else if (sellable <= 2) {
      stockBadge = '<span class="stock-pill low">' + sellable + ' Left (Low)</span>';
    } else {
      stockBadge = '<span class="stock-pill in">' + sellable + ' Available</span>';
    }

    var reservedNote = p.reserved ? '<div class="prod-cat">Physical: ' + p.stock + ' · Reserved: ' + p.reserved + '</div>' : '';
    if (p.daysToExpiry != null && p.daysToExpiry <= 30) {
      reservedNote += '<div class="prod-cat" style="color:' + (p.daysToExpiry < 0 ? '#b91c1c' : '#b45309') + ';font-weight:700">Expiry: ' + (p.daysToExpiry < 0 ? 'EXPIRED ' + Math.abs(p.daysToExpiry) + 'd ago' : p.daysToExpiry + 'd left') + '</div>';
    }
    var curQty = cartQuantities[p.id] || 0;

    html += '<tr>' +
      '<td><div><span class="sku-code">' + p.sku + '</span><span class="prod-name">' + p.name + '</span> <button type="button" class="btn btn-ghost btn-sm" title="Favourite" onclick="toggleFavorite(' + p.id + ',' + (p.favorite === true ? 'false' : 'true') + ')">' + (p.favorite === true ? '★' : '☆') + '</button></div>' +
      '<div class="prod-cat">' + p.category + ' · per ' + (p.unit || 'unit') + (p.barcode ? ' · ▦ ' + p.barcode : '') + '</div></td>' +
      '<td><span class="hsn-badge">HSN ' + p.hsn + '</span><span class="gst-badge">' + p.gstPercent + '% GST</span></td>' +
      '<td class="r"><strong>' + fmtMoney(p.price) + '</strong>' + (p.wholesalePrice ? '<div class="prod-cat">W: ' + fmtMoney(p.wholesalePrice) + '</div>' : '') + (p.offer ? '<div class="prod-cat" style="color:#15803d;font-weight:700">Buy ' + p.offer.buy + ' Get ' + p.offer.free + ' FREE</div>' : '') + '</td>' +
      '<td class="r">' + stockBadge + reservedNote + '</td>' +
      '<td class="c">' +
      '<div class="qty-stepper">' +
      '<button type="button" class="qty-btn" onclick="stepQty(' + p.id + ', -1)">-</button>' +
      '<input type="number" min="0" step="' + (isWeightUnit(p.unit) ? '0.5' : '1') + '" value="' + curQty + '" id="qty-' + p.id + '" onchange="onQtyInput(' + p.id + ', this.value)">' +
      '<button type="button" class="qty-btn" onclick="stepQty(' + p.id + ', 1)">+</button>' +
      '</div>' +
      '</td>' +
      '</tr>';
  }

  if (!html) {
    html = '<tr><td colspan="5" class="c" style="padding:24px;color:#64748b">No products match the current filter.</td></tr>';
  }

  document.querySelector('#products tbody').innerHTML = html;
}

window.stepQty = function (productId, delta) {
  var prod = allProducts.filter(function (x) { return String(x.id) === String(productId); })[0];
  var step = prod && isWeightUnit(prod.unit) ? 0.5 : 1;
  var current = Number(cartQuantities[productId] || 0);
  var next = Math.max(0, Math.round((current + delta * step) * 1000) / 1000);
  cartQuantities[productId] = next;
  var input = document.getElementById('qty-' + productId);
  if (input) input.value = next;
  updateCartPreview();
};

window.onQtyInput = function (productId, rawVal) {
  var val = Number(rawVal);
  if (isNaN(val) || val < 0) val = 0;
  val = Math.round(val * 1000) / 1000;
  cartQuantities[productId] = val;
  updateCartPreview();
};

function getSelectedCartItems() {
  var items = [];
  for (var i = 0; i < allProducts.length; i++) {
    var p = allProducts[i];
    var q = Number(cartQuantities[p.id] || 0);
    if (q > 0) {
      items.push({
        id: p.id,
        name: p.name,
        price: p.price,
        qty: q
      });
    }
  }
  return items;
}

var _previewSeq = 0;
var _previewTimer = null;
function postPreviewDebounced(payload, cb) {
  var seq = ++_previewSeq;
  clearTimeout(_previewTimer);
  _previewTimer = setTimeout(function () {
    post('/api/pricing/preview', payload, function (s, r) { if (seq === _previewSeq) cb(s, r); });
  }, 250);
}

function saveCartDraft() {
  try { localStorage.setItem('shopledger-cart', JSON.stringify(cartQuantities)); } catch (e) {}
}
function clearCartDraft() {
  try { localStorage.removeItem('shopledger-cart'); } catch (e) {}
}

function updateCartPreview() {
  saveCartDraft();
  var items = getSelectedCartItems();
  var countEl = document.getElementById('cart-count');
  var listEl = document.getElementById('cart-items-list');
  var feedbackEl = document.getElementById('coupon-feedback');
  var couponCode = document.getElementById('coupon').value;

  var totalUnits = 0;
  for (var i = 0; i < items.length; i++) {
    totalUnits += items[i].qty;
  }
  countEl.textContent = items.length + ' SKUs, ' + totalUnits + ' units';

  if (!items.length) {
    listEl.className = 'cart-items-empty';
    listEl.innerHTML = 'No items selected yet. Adjust quantities in the catalog table.';
    document.getElementById('preview-subtotal').textContent = '₹0.00';
    document.getElementById('preview-discount').textContent = '-₹0.00';
    document.getElementById('preview-tax').textContent = '₹0.00';
    document.getElementById('preview-total').textContent = '₹0.00';
    feedbackEl.textContent = '';
    return;
  }

  var miniHtml = '';
  for (var j = 0; j < items.length; j++) {
    var it = items[j];
    miniHtml += '<div class="cart-mini-item">' +
      '<span>' + it.name + ' &times; ' + it.qty + '</span>' +
      '<strong>' + fmtMoney(it.price * it.qty) + '</strong>' +
      '</div>';
  }
  listEl.className = '';
  listEl.innerHTML = miniHtml;

  var custSel = document.getElementById('customer-select');
  postPreviewDebounced({ items: items, coupon: couponCode, redeemPoints: Number(document.getElementById('redeem-points').value || 0), manualDiscount: Number(document.getElementById('manual-discount').value || 0), customerId: custSel && custSel.value ? Number(custSel.value) : null }, function (status, res) {
    if (!res || !res.totals) return;
    var t = res.totals;
    document.getElementById('preview-subtotal').textContent = fmtMoney(t.subtotal);
    document.getElementById('preview-discount').textContent = '-' + fmtMoney(t.discount);
    document.getElementById('preview-tax').textContent = fmtMoney(t.tax);
    document.getElementById('preview-total').textContent = fmtMoney(t.total);
    window._lastTotal = t.total;
    var amtEl = document.getElementById('amount-received');
    var cdEl = document.getElementById('changedue');
    var tendered = Number(amtEl && amtEl.value || 0) + Number(document.getElementById('pay-upi').value || 0) + Number(document.getElementById('pay-card').value || 0);
    if (tendered > 0 && cdEl) {
      var diff = tendered - t.total;
      cdEl.textContent = diff >= 0 ? 'Change due: ' + fmtMoney(diff) : 'Short by: ' + fmtMoney(-diff);
      cdEl.className = diff >= 0 ? 'field-hint ok' : 'field-hint err';
    }

    if (couponCode && res.couponStatus) {
      if (res.couponStatus.valid) {
        feedbackEl.className = 'field-hint ok';
        feedbackEl.textContent = 'Promo applied: saved ' + fmtMoney(t.discount);
      } else {
        feedbackEl.className = 'field-hint err';
        feedbackEl.textContent = res.couponStatus.error;
      }
    } else {
      feedbackEl.textContent = '';
    }
  });
}

function buildCategoryPills() {
  var seen = {};
  var cats = [];
  allProducts.forEach(function (p) { if (p.active === false) return; if (!seen[p.category]) { seen[p.category] = 1; cats.push(p.category); } });
  cats.sort();
  var html = '<button type="button" class="cat-pill' + (activeCategory === 'all' ? ' active' : '') + '" data-cat="all">All Items</button>';
  cats.forEach(function (c) {
    html += '<button type="button" class="cat-pill' + (activeCategory === c ? ' active' : '') + '" data-cat="' + c.replace(/"/g, '&quot;') + '">' + c + '</button>';
  });
  document.getElementById('pos-categories').innerHTML = html;
  bindCategoryPills();
  renderFavBar();
}

function renderFavBar() {
  var bar = document.getElementById('fav-bar');
  if (!bar) return;
  var favs = allProducts.filter(function (p) { return p.favorite === true && p.active !== false; });
  bar.innerHTML = favs.map(function (p) {
    return '<button type="button" class="promo-chip" onclick="addFavToCart(' + p.id + ')">★ ' + p.name + '</button>';
  }).join('');
}
window.addFavToCart = function (productId) {
  cartQuantities[productId] = (Number(cartQuantities[productId] || 0) + 1);
  renderCatalogTable();
  updateCartPreview();
};
window.toggleFavorite = function (productId, makeFav) {
  put('/api/products/' + productId, { favorite: makeFav }, function (s, r) {
    if (s < 300) loadProducts();
    else alert((r && r.error) || 'Update failed (admin PIN required)');
  });
};

function loadProducts() {
  get('/api/products?includeInactive=1', function (data) {
    if (!data) return;
    allProducts = data;
    buildCategoryPills();
    renderCatalogTable();
    renderInventoryAuditTable();
  });
}

function loadCustomersDropdown() {
  get('/api/customers', function (data) {
    if (!data || !data.customers) return;
    customersList = data.customers;

    var posSelect = document.getElementById('customer-select');
    var settleSelect = document.getElementById('settle-customer');

    var posOpts = '<option value="">-- Walk-in / Custom Name --</option>';
    var settleOpts = '';

    for (var i = 0; i < customersList.length; i++) {
      var c = customersList[i];
      posOpts += '<option value="' + c.id + '">' + c.name + ' (' + c.type + ' · Due: ' + fmtMoney(c.balance) + ' · ' + (c.pointsBalance || 0) + ' pts)</option>';
      settleOpts += '<option value="' + c.id + '">' + c.name + ' (Due: ' + fmtMoney(c.balance) + ')</option>';
    }

    posSelect.innerHTML = posOpts;
    settleSelect.innerHTML = settleOpts;
    var ppCust = document.getElementById('pp-customer');
    if (ppCust) ppCust.innerHTML = customersList.map(function (c) { return '<option value="' + c.id + '">' + c.name + '</option>'; }).join('');
    var ccCust = document.getElementById('cc-customer');
    if (ccCust) ccCust.innerHTML = customersList.map(function (c) { return '<option value="' + c.id + '">' + c.name + '</option>'; }).join('');

    renderKhataTable(data.customers, data.settlements || []);
  });
}

function loadOrders() {
  var search = document.getElementById('orders-search').value || '';
  var status = document.getElementById('orders-status').value || 'all';
  var from = document.getElementById('orders-from').value || '';
  var to = document.getElementById('orders-to').value || '';

  var qs = '?status=' + encodeURIComponent(status) +
    '&search=' + encodeURIComponent(search) +
    '&from=' + encodeURIComponent(from) +
    '&to=' + encodeURIComponent(to) +
    '&page=' + ordersPage + '&limit=' + ORDERS_LIMIT;

  get('/api/orders' + qs, function (data) {
    if (!data) return;
    var list = data;
    if (data.orders) {
      list = data.orders;
      ordersPages = data.pages || 1;
      ordersPage = data.page || ordersPage;
      var info = document.getElementById('orders-page-info');
      if (info) info.textContent = 'Page ' + ordersPage + ' of ' + ordersPages + ' · ' + (data.total || list.length) + ' orders';
      document.getElementById('btn-orders-prev').disabled = ordersPage <= 1;
      document.getElementById('btn-orders-next').disabled = ordersPage >= ordersPages;
    }
    window._ordersCache = list;
    data = list;
    var html = '';
    for (var i = 0; i < data.length; i++) {
      var o = data[i];
      var itemSummary = (o.items || []).map(function (it) {
        return it.name + ' (' + it.qty + ')';
      }).join(', ');

      var st = o.status || 'completed';
      var cancelBtn = st !== 'cancelled'
        ? ' <button type="button" class="btn btn-danger-outline" onclick="cancelOrder(' + o.id + ')">Cancel</button>' +
          ' <button type="button" class="btn btn-ghost btn-sm" onclick="returnOrder(' + o.id + ')">Return</button>' +
          ' <button type="button" class="btn btn-ghost btn-sm" onclick="repeatOrder(' + o.id + ')">Repeat</button>' +
          (st === 'pending' ? ' <a class="btn-link" href="/orders/' + o.id + '/challan" target="_blank">Challan</a>' +
            ' <button type="button" class="btn btn-ghost btn-sm" onclick="dispatchOrder(' + o.id + ')">Dispatch</button>' : '')
        : ' <button type="button" class="btn btn-secondary btn-sm" onclick="restoreOrder(' + o.id + ')">Restore</button>';

      html += '<tr>' +
        '<td><strong>#' + o.id + '</strong>' + (o.token ? '<div class="prod-cat">Token #' + o.token + '</div>' : '') + '</td>' +
        '<td>' + o.date + '</td>' +
        '<td><strong>' + (o.customer || 'Walk-in') + '</strong></td>' +
        '<td style="max-width:260px;font-size:12px;color:#475569">' + itemSummary + '</td>' +
        '<td><span class="sku-code">' + (o.paymentMode || 'cash').toUpperCase() + '</span></td>' +
        '<td>' + (o.coupon ? '<span class="gst-badge">' + o.coupon + '</span>' : '<span style="color:#94a3b8">-</span>') + '</td>' +
        '<td class="r">' + fmtMoney(o.subtotal) + '</td>' +
        '<td class="r" style="color:#15803d">' + (o.discount ? '-' + fmtMoney(o.discount) : '₹0.00') + '</td>' +
        '<td class="r">' + fmtMoney(o.tax) + '</td>' +
        '<td class="r"><strong>' + fmtMoney(o.total) + '</strong></td>' +
        '<td><span class="status-pill ' + st + '">' + st + '</span></td>' +
        '<td class="r" style="white-space:nowrap">' +
        '<a class="btn-link" href="/orders/' + o.id + '/invoice" target="_blank">Invoice &nearr;</a>' +
        ' <a class="btn-link" href="/orders/' + o.id + '/receipt" target="_blank">Receipt</a>' +
        ' <button type="button" class="btn btn-ghost btn-sm" onclick="copyBill(' + o.id + ')">Copy Bill</button>' +
        ' <button type="button" class="btn btn-ghost btn-sm" onclick="whatsappBill(' + o.id + ')">WhatsApp</button>' +
        ' <button type="button" class="btn btn-ghost btn-sm" onclick="emailBill(' + o.id + ')">Email</button>' +
        cancelBtn +
        '</td>' +
        '</tr>';
    }

    if (!html) {
      html = '<tr><td colspan="12" class="c" style="padding:24px;color:#64748b">No orders match the selected criteria.</td></tr>';
    }

    document.querySelector('#orders tbody').innerHTML = html;
  });
}

function billTextFor(o) {
  var lines = ['Bill #' + o.id + ' (' + o.date + ') — ' + (o.customer || 'Walk-in')];
  (o.items || []).forEach(function (it) { lines.push(it.qty + ' x ' + it.name + ' = ' + fmtMoney(Number(it.qty) * Number(it.price))); });
  lines.push('Subtotal ' + fmtMoney(o.subtotal) + (o.discount ? ' | Discount -' + fmtMoney(o.discount) : '') + ' | GST ' + fmtMoney(o.tax));
  lines.push('TOTAL ' + fmtMoney(o.total));
  return lines.join('\n');
}
window.whatsappBill = function (orderId) {
  var o = (window._ordersCache || []).filter(function (x) { return String(x.id) === String(orderId); })[0];
  if (!o) return;
  var phone = String(o.phone || '').replace(/\D/g, '');
  if (phone.length === 10) phone = '91' + phone;
  else if (phone.length === 11 && phone[0] === '0') phone = '91' + phone.slice(1);
  else if (phone.length === 12 && phone.indexOf('91') === 0) { /* ok */ }
  else {
    var entered = prompt('Customer WhatsApp number (10-digit mobile):', phone || '');
    if (!entered) return;
    phone = entered.replace(/\D/g, '');
    if (phone.length === 10) phone = '91' + phone;
    else if (phone.length === 11 && phone[0] === '0') phone = '91' + phone.slice(1);
    if (!/^91\d{10}$/.test(phone)) { alert('Could not recognise that number.'); return; }
  }
  window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(billTextFor(o)), '_blank');
};

window.copyBill = function (orderId) {
  var o = (window._ordersCache || []).filter(function (x) { return String(x.id) === String(orderId); })[0];
  var msgEl = document.getElementById('orders-action-msg');
  if (!o) return;
  var lines = ['Bill #' + o.id + ' (' + o.date + ') — ' + (o.customer || 'Walk-in')];
  (o.items || []).forEach(function (it) { lines.push(it.qty + ' x ' + it.name + ' = ' + fmtMoney(Number(it.qty) * Number(it.price))); });
  lines.push('Subtotal ' + fmtMoney(o.subtotal) + (o.discount ? ' | Discount -' + fmtMoney(o.discount) : '') + ' | GST ' + fmtMoney(o.tax));
  lines.push('TOTAL ' + fmtMoney(o.total));
  var text = lines.join('\n');
  function done() { msgEl.className = 'ok'; msgEl.textContent = 'Bill #' + o.id + ' copied to clipboard.'; }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done, function () { msgEl.className = 'err'; msgEl.textContent = text; });
  } else { msgEl.className = 'err'; msgEl.textContent = text; }
};

window.emailBill = function (orderId) {
  var o = (window._ordersCache || []).filter(function (x) { return String(x.id) === String(orderId); })[0];
  var to = prompt('Email invoice to:', (o && o.email) || '');
  if (!to) return;
  var msgEl = document.getElementById('orders-action-msg');
  post('/api/orders/' + orderId + '/email', { to: to }, function (status, res) {
    msgEl.className = status === 200 ? 'ok' : 'err';
    msgEl.textContent = status === 200 ? 'Invoice emailed to ' + to + '.' : ((res && res.error) || 'Email failed');
  });
};

window.dispatchOrder = function (orderId) {
  var msgEl = document.getElementById('orders-action-msg');
  var who = prompt('Assign delivery to (name, optional):', '');
  if (who === null) return;
  var charge = prompt('Delivery charge in Rs (0 if free):', '0');
  if (charge === null) return;
  post('/api/orders/' + orderId + '/dispatch', { assignedTo: who, deliveryCharge: Number(charge || 0) }, function (status, res) {
    if (status === 200) {
      msgEl.className = 'ok'; msgEl.textContent = 'Order #' + orderId + ' dispatched' + (who ? ' to ' + who : '') + '.';
      loadOrders();
    } else { msgEl.className = 'err'; msgEl.textContent = (res && res.error) || 'Dispatch failed'; }
  });
};

window.repeatOrder = function (orderId) {
  var msgEl = document.getElementById('orders-action-msg');
  post('/api/orders/' + orderId + '/repeat', {}, function (status, res) {
    if (status === 201) {
      msgEl.className = 'ok';
      msgEl.innerHTML = '<strong>Repeated!</strong> New order #' + res.id + ' (' + fmtMoney(res.total) + ') &middot; <a href="/orders/' + res.id + '/invoice" target="_blank">Invoice &nearr;</a>';
      loadOrders(); loadProducts(); loadDashboardSummary();
    } else { msgEl.className = 'err'; msgEl.textContent = (res && res.error) || 'Repeat failed'; }
  });
};

window.restoreOrder = function (orderId) {
  var msgEl = document.getElementById('orders-action-msg');
  post('/api/orders/' + orderId + '/restore', {}, function (status, res) {
    if (status === 200) {
      msgEl.className = 'ok'; msgEl.textContent = 'Order #' + orderId + ' restored.';
      loadOrders(); loadProducts(); loadDashboardSummary(); loadCustomersDropdown();
    } else { msgEl.className = 'err'; msgEl.textContent = (res && res.error) || 'Restore failed'; }
  });
};

window.returnOrder = function (orderId) {
  var reason = prompt('Return reason (e.g. damaged / wrong item):', 'Customer return');
  if (reason === null) return;
  var msgEl = document.getElementById('orders-action-msg');
  post('/api/orders/' + orderId + '/return', { reason: reason }, function (status, res) {
    if (status === 201) {
      msgEl.className = 'ok';
      msgEl.textContent = 'Return recorded for order #' + orderId + ' (' + fmtMoney(res.ret.amount) + '). Stock restored.';
      loadProducts(); loadDashboardSummary();
    } else { msgEl.className = 'err'; msgEl.textContent = (res && res.error) || 'Return failed'; }
  });
};

window.cancelOrder = function (orderId) {
  var msgEl = document.getElementById('orders-action-msg');
  post('/api/orders/' + orderId + '/cancel', { reason: 'Cancelled from Order Register' }, function (status, res) {
    if (status === 200) {
      msgEl.className = 'ok';
      msgEl.textContent = 'Order #' + orderId + ' has been marked as cancelled and inventory release was triggered.';
      loadOrders();
      loadProducts();
      loadCustomersDropdown();
      loadDashboardSummary();
    } else {
      msgEl.className = 'err';
      msgEl.textContent = (res && res.error) ? res.error : 'Failed to cancel order';
    }
  });
};

function renderKhataTable(customers, settlements) {
  var kq = (document.getElementById('khata-search') ? document.getElementById('khata-search').value : '').toLowerCase().trim();
  if (kq) {
    customers = customers.filter(function (c) {
      return String(c.name || '').toLowerCase().indexOf(kq) !== -1 || String(c.phone || '').indexOf(kq) !== -1;
    });
  }
  var html = '';
  for (var i = 0; i < customers.length; i++) {
    var c = customers[i];
    var balColor = c.balance > 0 ? '#b91c1c' : '#15803d';
    html += '<tr>' +
      '<td><strong>' + c.name + '</strong><div class="prod-cat">' + c.phone + '</div></td>' +
      '<td><span class="sku-code">' + c.type + '</span>' +
      (c.gstin ? '<div class="prod-cat">' + c.gstin + '</div>' : '') + '</td>' +
      '<td class="r">' + fmtMoney(c.creditLimit) + '</td>' +
      '<td class="r">' + fmtMoney(c.openingBalance) + '</td>' +
      '<td class="r">' + fmtMoney(c.totalBilled) + '</td>' +
      '<td class="r">' + fmtMoney(c.totalSettled) + '</td>' +
      '<td class="r"><strong style="color:' + balColor + '">' + (c.balance < 0 ? 'Advance ' + fmtMoney(-c.balance) : fmtMoney(c.balance)) + '</strong></td>' +
      '<td class="r">' + (c.active === false ? '<span class="stock-pill out">ON HOLD</span> ' : '') +
      '<button type="button" class="btn btn-ghost btn-sm" onclick="prefillSettlement(' + c.id + ')">Settle</button> ' +
      '<button type="button" class="btn btn-ghost btn-sm" onclick="window.open(\'/api/customers/' + c.id + '/statement?format=html\',\'_blank\')">Statement</button> ' +
      '<button type="button" class="btn btn-ghost btn-sm" onclick="toggleCustomerActive(' + c.id + ',' + (c.active === false ? 'true' : 'false') + ')">' + (c.active === false ? 'Activate' : 'Credit Hold') + '</button></td>' +
      '</tr>';
  }
  document.querySelector('#customers-table tbody').innerHTML = html;

  var feedHtml = '';
  for (var j = 0; j < settlements.length; j++) {
    var s = settlements[j];
    feedHtml += '<div class="settlement-card">' +
      '<div class="settlement-card-top"><span>' + s.customerName + '</span><span style="color:#15803d">+' + fmtMoney(s.amount) + '</span></div>' +
      '<div class="settlement-card-sub">' + s.date + ' · ' + String(s.mode).toUpperCase() + ' · ' + (s.note || '') + '</div>' +
      '</div>';
  }
  document.getElementById('settlements-list').innerHTML = feedHtml || '<div class="prod-cat">No settlements logged yet.</div>';
}

window.toggleCustomerActive = function (customerId, makeActive) {
  put('/api/customers/' + customerId, { active: makeActive }, function (s, r) {
    if (s < 300) { loadCustomersDropdown(); loadDashboardSummary(); }
    else alert((r && r.error) || 'Update failed');
  });
};

window.toggleProductActive = function (productId, makeActive) {
  put('/api/products/' + productId, { active: makeActive }, function (s, r) {
    if (s < 300) loadProducts();
    else alert((r && r.error) || 'Update failed (admin PIN required)');
  });
};

window.prefillSettlement = function (customerId) {
  document.getElementById('settle-customer').value = String(customerId);
  document.getElementById('settle-amount').focus();
};

function renderInventoryAuditTable() {
  var html = '';
  for (var i = 0; i < allProducts.length; i++) {
    var p = allProducts[i];
    var sellable = p.sellable != null ? p.sellable : p.stock;
    var health = '<span class="stock-pill in">Healthy</span>';
    if (p.active === false) {
      health = '<span class="stock-pill out">Inactive</span>';
    } else if (sellable === 0) {
      health = '<span class="stock-pill out">Depleted</span>';
    } else if (sellable <= 2) {
      health = '<span class="stock-pill low">Critical (1-2 Left)</span>';
    } else if (sellable <= p.reorderLevel) {
      health = '<span class="stock-pill low">Below Reorder (' + p.reorderLevel + ')</span>';
    }

    html += '<tr>' +
      '<td><span class="sku-code">' + p.sku + '</span></td>' +
      '<td><strong>' + p.name + '</strong></td>' +
      '<td>' + p.category + '</td>' +
      '<td><span class="hsn-badge">' + p.hsn + '</span></td>' +
      '<td class="r">' + p.gstPercent + '%</td>' +
      '<td class="r">' + fmtMoney(p.price) + '</td>' +
      '<td class="r">' + p.stock + '</td>' +
      '<td class="r">' + (p.reserved || 0) + '</td>' +
      '<td class="r"><strong>' + sellable + '</strong></td>' +
      '<td>' + health + '</td>' +
      '<td><button type="button" class="btn btn-ghost btn-sm" onclick="toggleProductActive(' + p.id + ',' + (p.active === false ? 'true' : 'false') + ')">' + (p.active === false ? 'Activate' : 'Deactivate') + '</button></td>' +
      '</tr>';
  }
  document.querySelector('#inventory-audit-table tbody').innerHTML = html;
}

function loadGstReconciliation() {
  get('/api/reports/gst-reconciliation', function (data) {
    if (!data || !data.rows) return;
    var pill = document.getElementById('recon-summary-pill');
    if (data.mismatchCount > 0) {
      pill.className = 'status-pill cancelled';
      pill.textContent = data.mismatchCount + ' of ' + data.totalChecked + ' Orders Mismatched (Δ ' + fmtMoney(data.totalDelta) + ')';
    } else {
      pill.className = 'status-pill completed';
      pill.textContent = 'All ' + data.totalChecked + ' Active Invoices Balanced';
    }

    var html = '';
    for (var i = 0; i < data.rows.length; i++) {
      var r = data.rows[i];
      var badge = r.matched
        ? '<span class="status-pill completed">Matched</span>'
        : '<span class="status-pill cancelled">Mismatch</span>';

      var deltaStr = (r.delta > 0 ? '+' : '') + fmtMoney(r.delta);
      var deltaStyle = r.matched ? 'color:#15803d' : 'color:#b91c1c;font-weight:700';

      html += '<tr>' +
        '<td><a class="btn-link" href="/orders/' + r.orderId + '/invoice" target="_blank">#' + r.orderId + ' &nearr;</a></td>' +
        '<td>' + r.date + '</td>' +
        '<td>' + r.customer + '</td>' +
        '<td>' + (r.coupon ? '<span class="gst-badge">' + r.coupon + '</span>' : '-') + '</td>' +
        '<td class="r">' + fmtMoney(r.ledgerSubtotal) + '</td>' +
        '<td class="r">-' + fmtMoney(r.ledgerDiscount) + '</td>' +
        '<td class="r">' + fmtMoney(r.ledgerTax) + '</td>' +
        '<td class="r"><strong>' + fmtMoney(r.ledgerTotal) + '</strong></td>' +
        '<td class="r">-' + fmtMoney(r.invoiceDiscount) + '</td>' +
        '<td class="r">' + fmtMoney(r.invoiceTax) + '</td>' +
        '<td class="r"><strong>' + fmtMoney(r.invoiceTotal) + '</strong></td>' +
        '<td class="r" style="' + deltaStyle + '">' + deltaStr + '</td>' +
        '<td>' + badge + '</td>' +
        '</tr>';
    }
    document.querySelector('#recon-table tbody').innerHTML = html;
  });
}

function showTab(which) {
  var tabs = ['new', 'orders', 'khata', 'audit', 'manage', 'analytics', 'agent'];
  for (var i = 0; i < tabs.length; i++) {
    var t = tabs[i];
    document.getElementById('view-' + t).style.display = (t === which) ? '' : 'none';
    document.getElementById('tab-' + t).className = (t === which) ? 'tab-link active' : 'tab-link';
  }
  if (which === 'orders') loadOrders();
  if (which === 'khata') loadCustomersDropdown();
  if (which === 'audit') {
    loadGstReconciliation();
    renderInventoryAuditTable();
  }
  if (which === 'manage') { loadManage(); }
  if (which === 'analytics') { loadAnalytics(); }
  if (which === 'agent') { loadAgentPanel(); }
}

var pendingAgentAction = null;

function agentBubble(who, text, skipSave) {
  var log = document.getElementById('agent-log');
  var div = document.createElement('div');
  div.className = 'settlement-card';
  div.innerHTML = '<div class="settlement-card-top"><span>' + who + '</span></div><div class="settlement-card-sub" style="white-space:pre-line">' +
    String(text).replace(/</g, '&lt;') + '</div>';
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
  if (!skipSave) {
    try {
      var hist = JSON.parse(localStorage.getItem('shopledger-agent-chat') || '[]');
      hist.push({ who: who, text: String(text) });
      localStorage.setItem('shopledger-agent-chat', JSON.stringify(hist.slice(-40)));
    } catch (e) {}
  }
}

var _agentHistoryRestored = false;
function restoreAgentHistory() {
  if (_agentHistoryRestored) return;
  _agentHistoryRestored = true;
  try {
    var hist = JSON.parse(localStorage.getItem('shopledger-agent-chat') || '[]');
    hist.forEach(function (h) { agentBubble(h.who, h.text, true); });
  } catch (e) {}
}

function loadAgentPanel() {
  restoreAgentHistory();
  get('/api/agent/skills', function (d) {
    if (!d || !d.skills) return;
    document.getElementById('agent-skills').innerHTML = d.skills.map(function (s) {
      return '<div class="cart-mini-item"><span><strong>' + s.name + '</strong> — ' + s.description + '</span>' +
        (s.mutating ? '<span class="gst-badge">CONFIRM</span>' : '<span class="gst-badge">READ</span>') + '</div>';
    }).join('');
  });
  loadNotifications();
}

function loadNotifications() {
  get('/api/automations', function (d) {
    if (!d) return;
    var list = d.notifications || [];
    var unread = list.filter(function (n) { return !n.read; }).length;
    var badge = document.getElementById('badge-notifications');
    badge.style.display = unread ? '' : 'none';
    badge.textContent = unread;
    document.getElementById('notifications-list').innerHTML = list.length
      ? list.slice(0, 20).map(function (n) {
          return '<div class="settlement-card"><div class="settlement-card-top"><span>' + n.title + '</span><span>' + n.severity + '</span></div>' +
            '<div class="settlement-card-sub">' + n.detail + ' · ' + n.date + '</div>' +
            (n.read ? '' : '<button type="button" class="btn btn-ghost btn-sm" onclick="markNotificationRead(' + n.id + ')">Mark read</button>') + '</div>';
        }).join('')
      : '<div class="prod-cat">No alerts. Press "Run Checks".</div>';
  });
}

var agentContext = {};

function sendAgentMessage(message) {
  if (!message) return;
  agentBubble('You', message);
  document.getElementById('agent-confirm-box').innerHTML = '';
  var typing = document.createElement('div');
  typing.id = 'agent-typing';
  typing.className = 'settlement-card';
  typing.innerHTML = '<div class="settlement-card-sub">Agent is thinking…</div>';
  document.getElementById('agent-log').appendChild(typing);
  post('/api/agent/chat', { message: message, context: agentContext }, function (status, res) {
    var t = document.getElementById('agent-typing');
    if (t) t.remove();
    if (res && res.context) agentContext = res.context;
    if (!res) { agentBubble('Agent', 'No response from agent.'); return; }
    agentBubble('Agent' + (res.skill ? ' · ' + res.skill : ''), res.text || res.error || 'Done.');
    if (res.needsConfirmation && res.skill) {
      pendingAgentAction = { skill: res.skill, args: res.args || {}, message: message };
      document.getElementById('agent-confirm-box').innerHTML =
        '<button type="button" class="btn btn-primary btn-block" id="btn-agent-confirm">✓ Confirm &amp; Run</button>' +
        '<button type="button" class="btn btn-ghost btn-block" id="btn-agent-cancel">Cancel</button>';
      document.getElementById('btn-agent-confirm').onclick = function () {
        post('/api/agent/chat', { message: message, skill: pendingAgentAction.skill, args: pendingAgentAction.args, confirm: true, context: agentContext }, function (s2, r2) {
          agentBubble('Agent', (r2 && r2.text) || 'Failed.');
          document.getElementById('agent-confirm-box').innerHTML = '';
          pendingAgentAction = null;
          refreshAll(); loadNotifications();
        });
      };
      document.getElementById('btn-agent-cancel').onclick = function () {
        document.getElementById('agent-confirm-box').innerHTML = '';
        pendingAgentAction = null;
        agentBubble('Agent', 'Cancelled — nothing was changed.');
      };
    }
  });
}

function manageMsg(ok, text) {
  var el = document.getElementById('manage-msg');
  el.className = ok ? 'ok' : 'err';
  el.textContent = text;
}
function refreshAll() { loadProducts(); loadCustomersDropdown(); loadDashboardSummary(); }

function loadHeldBills() {
  get('/api/held-bills', function (d) {
    var el = document.getElementById('held-list');
    if (!el) return;
    el.innerHTML = (d || []).map(function (b) {
      var est = (b.items || []).reduce(function (s, it) { return s + Number(it.price || 0) * Number(it.qty || 0); }, 0);
      return '<div class="cart-mini-item"><span>Held #' + b.id + ' · ' + b.customer + ' (' + b.items.length + ' items · ' + fmtMoney(est) + ')</span>' +
        '<button type="button" class="btn btn-ghost btn-sm" onclick="recallBill(' + b.id + ')">Recall</button></div>';
    }).join('') || '<div class="prod-cat">No held bills.</div>';
  });
}
window._heldCache = [];
window.recallBill = function (id) {
  get('/api/held-bills', function (d) {
    var b = (d || []).filter(function (x) { return String(x.id) === String(id); })[0];
    if (!b) return;
    cartQuantities = {};
    (b.items || []).forEach(function (it) { cartQuantities[it.id] = Number(it.qty || 0); });
    document.getElementById('customer').value = b.customer || '';
    document.getElementById('coupon').value = b.coupon || '';
    document.getElementById('payment-mode').value = b.paymentMode || 'cash';
    renderCatalogTable(); updateCartPreview();
    var x = new XMLHttpRequest(); x.open('DELETE', '/api/held-bills/' + id); withPin(x); x.onload = loadHeldBills; x.send();
  });
};

function loadShiftsAndSuppliers() {
  get('/api/shifts', function (d) {
    var el = document.getElementById('shift-info');
    if (!el || !d) return;
    el.textContent = d.current
      ? ('Shift #' + d.current.id + ' open — ' + d.current.cashier + ' (opening ' + fmtMoney(d.current.openingCash) + ')')
      : 'No open shift.';
  });
  get('/api/suppliers', function (d) {
    var sel = document.getElementById('sup-select');
    var rcSel = document.getElementById('rc-supplier');
    if (rcSel) rcSel.innerHTML = (d || []).filter(function (s) { return s.id != null; }).map(function (s) { return '<option value="' + s.id + '">' + s.name + '</option>'; }).join('');
    var poSel = document.getElementById('po-supplier');
    if (poSel) poSel.innerHTML = '<option value="">— General / unspecified —</option>' + (d || []).filter(function (s) { return s.id != null; }).map(function (s) { return '<option value="' + s.id + '">' + s.name + '</option>'; }).join('');
    var list = document.getElementById('suppliers-list');
    if (sel) sel.innerHTML = (d || []).filter(function (s) { return s.id != null; }).map(function (s) {
      return '<option value="' + s.id + '">' + s.name + '</option>';
    }).join('');
    if (list) list.innerHTML = (d || []).map(function (s) {
      var btn = s.id != null ? ' <button type="button" class="btn btn-ghost btn-sm" onclick="window.open(\'/api/suppliers/' + s.id + '/statement?format=html\',\'_blank\')">Statement</button>' : '';
      var payableLabel = s.payable < 0 ? '<strong style="color:#15803d">Advance ' + fmtMoney(-s.payable) + '</strong>' : '<strong>' + fmtMoney(s.payable) + ' payable</strong>';
      return '<div class="cart-mini-item"><span>' + s.name + (s.legacy ? ' (from purchases)' : '') + '</span><span>' + payableLabel + btn + '</span></div>';
    }).join('') || '<div class="prod-cat">No suppliers yet.</div>';
  });
}

function loadUsersAndBackups() {
  get('/api/users', function (d) {
    var el = document.getElementById('users-list');
    if (el) el.innerHTML = (d || []).map(function (u) {
      return '<div class="cart-mini-item"><span>' + u.name + ' · ' + u.role + (u.active === false ? ' (inactive)' : '') + '</span>' +
        '<button type="button" class="btn btn-ghost btn-sm" onclick="toggleUserActive(' + u.id + ',' + (u.active === false ? 'true' : 'false') + ')">' + (u.active === false ? 'Activate' : 'Deactivate') + '</button></div>';
    }).join('') || '<div class="prod-cat">No DB users yet (env PIN still works as admin).</div>';
  });
  var key = document.getElementById('admin-key').value || '';
  get('/api/admin/backups?key=' + encodeURIComponent(key), function (d) {
    var el = document.getElementById('backups-list');
    if (!el || !d || d.error) { if (el && key) el.innerHTML = '<div class="prod-cat">Enter a valid admin key to list snapshots.</div>'; return; }
    el.innerHTML = (d || []).map(function (b) {
      return '<div class="cart-mini-item"><span>' + b.name + ' (' + Math.round(b.size / 1024) + ' KB)</span>' +
        '<button type="button" class="btn btn-ghost btn-sm" onclick="restoreBackup(\'' + b.name + '\')">Restore</button></div>';
    }).join('') || '<div class="prod-cat">No snapshots yet.</div>';
  });
}
window.toggleUserActive = function (id, makeActive) {
  put('/api/users/' + id, { active: makeActive }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'User updated.' : ((r && r.error) || 'Update failed (admin PIN required)'));
    loadUsersAndBackups();
  });
};
window.restoreBackup = function (name) {
  if (!confirm('Restore snapshot ' + name + '? Current data will be replaced.')) return;
  var key = document.getElementById('admin-key').value || '';
  post('/api/admin/backups/' + encodeURIComponent(name) + '/restore?key=' + encodeURIComponent(key), {}, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Backup restored.' : ((r && r.error) || 'Restore failed (check admin key)'));
    if (s < 300) refreshAll();
  });
};

function loadPurchaseOrders() {
  get('/api/purchase-orders', function (d) {
    var el = document.getElementById('po-list');
    if (!el) return;
    el.innerHTML = (d || []).map(function (po) {
      var actions = po.status === 'received' || po.status === 'cancelled' ? '' :
        ' <button type="button" class="btn btn-ghost btn-sm" onclick="receivePo(' + po.id + ')">Receive</button>' +
        ' <button type="button" class="btn btn-ghost btn-sm" onclick="emailPo(' + po.id + ')">Email PO</button>' +
        ' <button type="button" class="btn btn-ghost btn-sm" onclick="cancelPo(' + po.id + ')">Cancel PO</button>';
      return '<div class="settlement-card"><div class="settlement-card-top"><span>PO #' + po.id + ' · ' + po.status + '</span><span>' + fmtMoney(po.total) + '</span></div>' +
        '<div class="settlement-card-sub">' + po.date + ' · ' + (po.supplierName || 'General') + ' · ' + po.lines.length + ' lines' + actions + '</div></div>';
    }).join('') || '<div class="prod-cat">No purchase orders yet.</div>';
  });
}
window.emailPo = function (id) {
  var to = prompt('Email purchase order to:', '');
  if (!to) return;
  post('/api/purchase-orders/' + id + '/email', { to: to }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'PO emailed to ' + to + '.' : ((r && r.error) || 'Email failed'));
  });
};
window.receivePo = function (id) {
  post('/api/purchase-orders/' + id + '/receive', {}, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'PO #' + id + ' received — stock updated.' : ((r && r.error) || 'Receive failed'));
    if (s < 300) { loadPurchaseOrders(); refreshAll(); loadShiftsAndSuppliers(); }
  });
};
window.cancelPo = function (id) {
  post('/api/purchase-orders/' + id + '/status', { status: 'cancelled' }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'PO #' + id + ' cancelled.' : ((r && r.error) || 'Cancel failed'));
    if (s < 300) loadPurchaseOrders();
  });
};

function loadCorePanels() {
  get('/api/salesmen', function (d) {
    var list = document.getElementById('salesmen-list');
    if (list) list.innerHTML = (d || []).map(function (s) {
      return '<div class="cart-mini-item"><span>' + s.name + (s.area ? ' · ' + s.area : '') + '</span><strong>' + s.orderCount + ' orders · ' + fmtMoney(s.totalBilled) + '</strong></div>';
    }).join('') || '<div class="prod-cat">No salesmen yet.</div>';
    var sel = document.getElementById('order-salesman');
    if (sel) {
      var cur = sel.value;
      sel.innerHTML = '<option value="">— None —</option>' + (d || []).filter(function (s) { return s.active !== false; }).map(function (s) { return '<option value="' + s.id + '">' + s.name + '</option>'; }).join('');
      sel.value = cur || '';
    }
  });
  get('/api/batches', function (d) {
    var el = document.getElementById('batches-list');
    if (el) el.innerHTML = (d || []).slice(0, 12).map(function (b) {
      return '<div class="cart-mini-item"><span>' + b.name + ' [' + b.batchNo + '] ×' + b.qty + (b.expiryDate ? ' · exp ' + b.expiryDate : '') + '</span><strong>' + (b.daysToExpiry != null ? b.daysToExpiry + 'd' : '') + '</strong></div>';
    }).join('') || '<div class="prod-cat">No batches tracked.</div>';
  });
  get('/api/vendors', function (d) {
    var el = document.getElementById('vendors-list');
    if (el) el.innerHTML = (d || []).map(function (v) {
      return '<div class="cart-mini-item"><span>' + v.name + (v.firm ? ' · ' + v.firm : '') + ' (' + (v.type || 'Services') + ')</span><strong>' + (v.phone || '') + '</strong></div>';
    }).join('') || '<div class="prod-cat">No vendors yet.</div>';
  });
  get('/api/reports/valuation-snapshots', function (d) {
    var el = document.getElementById('snapshots-list');
    if (el) el.innerHTML = (d || []).map(function (s) {
      return '<div class="cart-mini-item"><span>#' + s.id + ' ' + s.date + (s.label ? ' · ' + s.label : '') + '</span><strong>' + fmtMoney(s.totalAtSellPrice) + '</strong></div>';
    }).join('') || '<div class="prod-cat">No snapshots yet.</div>';
  });
}
document.getElementById('btn-add-salesman').onclick = function () {
  post('/api/salesmen', { name: document.getElementById('sm-name').value, area: document.getElementById('sm-area').value, phone: document.getElementById('sm-phone').value, email: document.getElementById('sm-email').value }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Salesman added: ' + r.name : ((r && r.error) || 'Failed'));
    if (s < 300) loadCorePanels();
  });
};
document.getElementById('btn-add-batch').onclick = function () {
  var exp = document.getElementById('bt-expiry').value;
  post('/api/batches', {
    productId: Number(document.getElementById('bt-product').value),
    batchNo: document.getElementById('bt-no').value || undefined,
    qty: Number(document.getElementById('bt-qty').value),
    unitCost: document.getElementById('bt-cost').value || undefined,
    expiryDate: exp ? (function () { var p = exp.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; })() : ''
  }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Batch added: ' + r.batchNo : ((r && r.error) || 'Failed'));
    if (s < 300) loadCorePanels();
  });
};
document.getElementById('btn-add-vendor').onclick = function () {
  post('/api/vendors', { name: document.getElementById('vn-name').value, type: document.getElementById('vn-type').value, phone: document.getElementById('vn-phone').value, email: document.getElementById('vn-email').value }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Vendor added: ' + r.name : ((r && r.error) || 'Failed'));
    if (s < 300) loadCorePanels();
  });
};
document.getElementById('btn-snapshot').onclick = function () {
  post('/api/reports/valuation-snapshots', { label: document.getElementById('snap-label').value }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Snapshot #' + r.id + ' taken (' + r.rows.length + ' SKUs).' : ((r && r.error) || 'Failed'));
    if (s < 300) loadCorePanels();
  });
};

function loadManage() {
  loadCorePanels();
  loadContractsAndPlans();
  loadPurchaseOrders();
  loadUsersAndBackups();
  loadShiftsAndSuppliers();
  var btSel = document.getElementById('bt-product');
  if (btSel) btSel.innerHTML = allProducts.map(function (p) { return '<option value="' + p.id + '">' + p.name + ' (' + p.sku + ')</option>'; }).join('');
  var sel = document.getElementById('pur-product');
  var stSel = document.getElementById('st-product');
  var wgSel = document.getElementById('wg-product');
  var rcProdSel = document.getElementById('rc-product');
  var ccProdSel = document.getElementById('cc-product');
  var opts = allProducts.map(function (p) { return '<option value="' + p.id + '">' + p.name + ' (' + p.sku + ')</option>'; }).join('');
  sel.innerHTML = opts;
  if (stSel) stSel.innerHTML = opts;
  if (wgSel) wgSel.innerHTML = opts;
  if (rcProdSel) rcProdSel.innerHTML = opts;
  if (ccProdSel) ccProdSel.innerHTML = opts;
  get('/api/purchases', function (d) {
    document.getElementById('purchases-list').innerHTML = (d || []).slice(0, 8).map(function (p) {
      var ret = p.returnedQty ? ' · returned ' + p.returnedQty : '';
      return '<div class="settlement-card"><div class="settlement-card-top"><span>' + p.name + ' ×' + p.qty + ret + '</span><span>' + fmtMoney(p.total) + '</span></div><div class="settlement-card-sub">' + p.date + ' · ' + (p.supplier || '') + ' · Purchase #' + p.id + '</div>' +
        '<button type="button" class="btn btn-ghost btn-sm" onclick="returnPurchase(' + p.id + ')">Return to Supplier</button></div>';
    }).join('') || '<div class="prod-cat">No purchases recorded.</div>';
  });
  get('/api/expenses', function (d) {
    document.getElementById('expenses-list').innerHTML = (d || []).slice(0, 8).map(function (e) {
      return '<div class="settlement-card"><div class="settlement-card-top"><span>' + e.description + '</span><span>' + fmtMoney(e.amount) + '</span></div><div class="settlement-card-sub">' + e.date + ' · ' + e.category + '</div></div>';
    }).join('') || '<div class="prod-cat">No expenses recorded.</div>';
  });
  get('/api/coupons', function (d) {
    var el = document.getElementById('coupons-list');
    if (el) el.innerHTML = (d || []).map(function (c) {
      return '<div class="cart-mini-item"><span><strong>' + c.code + '</strong> — ' + c.description + '</span><strong>' + (c.type === 'percent' ? c.value + '% off' : fmtMoney(c.value) + ' off') + '</strong></div>';
    }).join('') || '<div class="prod-cat">No active coupons.</div>';
  });
  get('/api/audit', function (d) {
    document.getElementById('audit-list').innerHTML = (d || []).slice(0, 10).map(function (a) {
      return '<div class="settlement-card"><div class="settlement-card-top"><span>' + a.action + '</span></div><div class="settlement-card-sub">' + a.details + '</div></div>';
    }).join('') || '<div class="prod-cat">No activity yet.</div>';
  });
}

function barRows(obj, money) {
  var keys = Object.keys(obj || {});
  var max = 0; keys.forEach(function (k) { max = Math.max(max, obj[k]); });
  if (!keys.length) return '<div class="prod-cat">No data.</div>';
  return keys.map(function (k) {
    var pct = max ? Math.round(obj[k] / max * 100) : 0;
    return '<div style="margin:6px 0"><div style="display:flex;justify-content:space-between;font-size:13px"><span>' + k + '</span><strong>' + (money ? fmtMoney(obj[k]) : obj[k]) + '</strong></div>' +
      '<div style="height:8px;background:#e2e8f0;border-radius:4px"><div style="height:8px;width:' + pct + '%;background:#0f766e;border-radius:4px"></div></div></div>';
  }).join('');
}

function analyticsQs() {
  var from = document.getElementById('an-from').value || '';
  var to = document.getElementById('an-to').value || '';
  if (!from && !to) return '';
  return '?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to);
}

function loadAnalytics() {
  var el = document.getElementById('analytics-body');
  get('/api/reports/analytics' + analyticsQs(), function (d) {
    if (!d) { el.innerHTML = 'Failed to load analytics.'; return; }
    var byDay = {};
    (d.salesByDay || []).forEach(function (r) { byDay[r.date] = r.revenue; });
    el.innerHTML =
      '<div class="kpi-grid" style="margin-bottom:16px">' +
      '<div class="kpi-card"><div class="kpi-label">Avg Order Value</div><div class="kpi-value">' + fmtMoney(d.avgOrderValue) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Units Sold</div><div class="kpi-value">' + d.totalUnits + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Est. Profit</div><div class="kpi-value">' + fmtMoney(d.estimatedProfit) + '</div><div class="kpi-foot">Purchases ' + fmtMoney(d.purchasesTotal) + ' · Expenses ' + fmtMoney(d.expensesTotal) + ' · Returns ' + fmtMoney(d.returnsTotal) + '</div></div>' +
      '</div>' +
      '<h3 class="sub-heading">Sales by Day</h3>' + barRows(byDay, true) +
      '<h3 class="sub-heading">Sales by Category</h3>' + barRows(d.salesByCategory, true) +
      '<h3 class="sub-heading">Sales by Payment</h3>' + barRows(d.salesByPayment, true) +
      '<h3 class="sub-heading">GST by Slab</h3>' + (d.gstBySlab || []).map(function (g) { return '<div class="cart-mini-item"><span>' + g.slab + ' (taxable ' + fmtMoney(g.taxable) + ')</span><strong>' + fmtMoney(g.tax) + '</strong></div>'; }).join('') +
      '<h3 class="sub-heading">Top Products</h3>' + (d.topProducts || []).map(function (p, i) { return '<div class="cart-mini-item"><span>' + (i + 1) + '. ' + p.name + ' (' + p.qty + ' sold)</span><strong>' + fmtMoney(p.revenue) + '</strong></div>'; }).join('') +
      '<h3 class="sub-heading">Low Stock</h3>' + (d.lowStock || []).map(function (p) { return '<div class="cart-mini-item"><span>' + p.name + '</span><strong>' + p.sellable + ' left</strong></div>'; }).join('') || '<div class="prod-cat">All stocked.</div>' +
      '<div id="gst-report-box"></div><div id="commission-box"></div>';
    get('/api/reports/gst' + analyticsQs(), function (g) {
      var box = document.getElementById('gst-report-box');
      if (!box || !g) return;
      box.innerHTML = '<h3 class="sub-heading">GST Filing Summary (' + (g.fiscalYear || '') + ') <a href="/api/reports/gst.csv' + analyticsQs() + '" class="btn-link">HSN CSV ↓</a> · <a href="/api/reports/gstr1.csv' + analyticsQs() + '" class="btn-link">GSTR-1 B2B CSV ↓</a></h3>' +
        '<div class="cart-mini-item"><span>Taxable value (orders ' + g.orderCount + ')</span><strong>' + fmtMoney(g.taxableValue) + '</strong></div>' +
        '<div class="cart-mini-item"><span>CGST</span><strong>' + fmtMoney(g.cgst) + '</strong></div>' +
        '<div class="cart-mini-item"><span>SGST</span><strong>' + fmtMoney(g.sgst) + '</strong></div>' +
        (g.bySlab || []).map(function (s) { return '<div class="cart-mini-item"><span>Slab ' + s.slab + ' — taxable ' + fmtMoney(s.taxable) + '</span><strong>' + fmtMoney(s.tax) + '</strong></div>'; }).join('');
    });
    get('/api/reports/commission' + analyticsQs(), function (c) {
      var box = document.getElementById('commission-box');
      if (!box || !c) return;
      box.innerHTML = '<h3 class="sub-heading">Sales Commission (' + (c.ratePercent || 0) + '%)</h3>' +
        ((c.rows && c.rows.length) ? c.rows.map(function (r) {
          return '<div class="cart-mini-item"><span>' + r.user + ' — ' + fmtMoney(r.grossTotal) + ' billed (' + r.orders + ' orders)</span><strong>' + fmtMoney(r.commission) + '</strong></div>';
        }).join('') : '<div class="prod-cat">No commissioned sales in range.</div>');
    });
  });
}

function refreshCurrentUser() {
  get('/api/auth/me', function (data, status) {
    var el = document.getElementById('current-user');
    if (data && data.user) {
      el.style.display = '';
      el.textContent = data.user.name + ' · ' + data.user.role;
    } else {
      el.style.display = 'none';
    }
  });
}

// Event bindings
document.getElementById('tab-new').onclick = function () { showTab('new'); return false; };
document.getElementById('tab-orders').onclick = function () { showTab('orders'); return false; };
document.getElementById('tab-khata').onclick = function () { showTab('khata'); return false; };
document.getElementById('tab-audit').onclick = function () { showTab('audit'); return false; };
document.getElementById('tab-manage').onclick = function () { showTab('manage'); return false; };
document.getElementById('tab-analytics').onclick = function () { showTab('analytics'); return false; };
document.getElementById('tab-agent').onclick = function () { showTab('agent'); return false; };
document.getElementById('btn-agent-send').onclick = function () {
  var input = document.getElementById('agent-input');
  sendAgentMessage(input.value.trim()); input.value = ''; input.focus();
};
document.getElementById('agent-input').addEventListener('keydown', function (e) {
  if (e.key === 'Enter') document.getElementById('btn-agent-send').click();
});
var agentChips = document.querySelectorAll('#agent-chips .promo-chip');
for (var aIdx = 0; aIdx < agentChips.length; aIdx++) {
  agentChips[aIdx].onclick = function () { sendAgentMessage(this.getAttribute('data-msg')); };
}
document.getElementById('btn-run-automations').onclick = function () {
  post('/api/automations/run', {}, function (s, r) {
    agentBubble('Automations', r && r.created ? (r.created.length + ' new alert(s) raised.') : 'Checks complete.');
    loadNotifications();
  });
};
document.getElementById('btn-refresh-analytics').onclick = loadAnalytics;
document.getElementById('btn-apply-analytics-range').onclick = loadAnalytics;
document.getElementById('btn-fy-range').onclick = function () {
  var now = new Date();
  var fyStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  function fmt(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  document.getElementById('an-from').value = fmt(new Date(fyStart, 3, 1));
  document.getElementById('an-to').value = fmt(new Date(fyStart + 1, 2, 31));
  loadAnalytics();
};
document.getElementById('btn-print-labels').onclick = function () { window.open('/api/labels', '_blank'); };
document.getElementById('btn-reserve').onclick = function () { reserveAction('reserve'); };
document.getElementById('btn-release').onclick = function () { reserveAction('release'); };
function reserveAction(action) {
  post('/api/products/' + document.getElementById('st-product').value + '/reserve', { qty: Number(document.getElementById('rv-qty').value || 0), action: action }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Reserved: ' + r.reserved + ' · Sellable: ' + r.sellable : ((r && r.error) || 'Reserve failed'));
    if (s < 300) refreshAll();
  });
}
document.getElementById('btn-share-catalog').onclick = function () {
  var lines = ['Price List'];
  allProducts.filter(function (p) { return p.sellable > 0; }).slice(0, 30).forEach(function (p) {
    lines.push('- ' + p.name + ': ' + fmtMoney(p.price) + ' / ' + (p.unit || 'unit'));
  });
  window.open('https://wa.me/?text=' + encodeURIComponent(lines.join('\n')), '_blank');
};
document.addEventListener('keydown', function (e) {
  var tag = document.activeElement ? document.activeElement.tagName : '';
  var typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
  if (e.ctrlKey && (e.key === 's' || e.key === 'S')) { e.preventDefault(); document.getElementById('btn-hold-bill').click(); return; }
  if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); document.getElementById('place').click(); return; }
  if (e.key === '?' && !typing) { toggleShortcutsHelp(); return; }
  if (e.key === '/' && !typing) { e.preventDefault(); document.getElementById('pos-search').focus(); }
});
function toggleShortcutsHelp(force) {
  var el = document.getElementById('shortcuts-help');
  el.style.display = force != null ? (force ? '' : 'none') : (el.style.display === 'none' ? '' : 'none');
}
document.getElementById('btn-shortcuts-help').onclick = function () { toggleShortcutsHelp(); };
document.getElementById('btn-close-help').onclick = function () { toggleShortcutsHelp(false); };
document.getElementById('recon-alert-btn').onclick = function () { showTab('audit'); };

document.getElementById('pos-search').oninput = function () {
  renderCatalogTable();
};
document.getElementById('pos-sort').onchange = function () { renderCatalogTable(); };
document.getElementById('khata-search').oninput = function () { loadCustomersDropdown(); };

function bindCategoryPills() {
  var catButtons = document.querySelectorAll('#pos-categories .cat-pill');
  for (var cIdx = 0; cIdx < catButtons.length; cIdx++) {
    catButtons[cIdx].onclick = function () {
      activeCategory = this.getAttribute('data-cat');
      for (var j = 0; j < catButtons.length; j++) {
        catButtons[j].className = 'cat-pill';
      }
      this.className = 'cat-pill active';
      renderCatalogTable();
    };
  }
}
bindCategoryPills();

var promoChips = document.querySelectorAll('#promo-chips .promo-chip');
for (var pIdx = 0; pIdx < promoChips.length; pIdx++) {
  promoChips[pIdx].onclick = function () {
    document.getElementById('coupon').value = this.getAttribute('data-code');
    updateCartPreview();
  };
}

document.getElementById('coupon').oninput = function () {
  updateCartPreview();
};

document.getElementById('customer-select').onchange = function () {
  var val = this.value;
  var walkinGroup = document.getElementById('walkin-name-group');
  if (val) {
    walkinGroup.style.display = 'none';
  } else {
    walkinGroup.style.display = '';
  }
  var cust = customersList.filter(function (c) { return String(c.id) === String(val); })[0];
  document.getElementById('cust-points').textContent = cust ? ((cust.pointsBalance || 0) + ' pts') : 'Walk-in';
  updateCartPreview();
};
document.getElementById('redeem-points').onchange = function () { updateCartPreview(); };
document.getElementById('manual-discount').onchange = function () { updateCartPreview(); };
document.getElementById('pay-upi').onchange = function () { updateCartPreview(); };
document.getElementById('pay-card').onchange = function () { updateCartPreview(); };

function newIdempotencyKey() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'idem-' + Date.now() + '-' + Math.random().toString(16).slice(2);
}
var currentIdempotencyKey = newIdempotencyKey();

document.getElementById('clear-cart').onclick = function () {
  cartQuantities = {};
  clearCartDraft();
  document.getElementById('coupon').value = '';
  document.getElementById('customer').value = '';
  document.getElementById('customer-select').value = '';
  document.getElementById('walkin-name-group').style.display = '';
  document.getElementById('msg').className = '';
  document.getElementById('msg').innerHTML = '';
  renderCatalogTable();
  updateCartPreview();
};

document.getElementById('place').onclick = function () {
  var items = getSelectedCartItems();
  var msg = document.getElementById('msg');
  if (!items.length) {
    msg.className = 'err';
    msg.innerHTML = 'Pick at least one item from the catalog';
    return;
  }

  var selectedCustId = document.getElementById('customer-select').value;
  var splitPayments = [];
  [['cash', document.getElementById('amount-received').value], ['upi', document.getElementById('pay-upi').value], ['card', document.getElementById('pay-card').value]].forEach(function (pair) {
    var amt = Number(pair[1] || 0);
    if (amt > 0) splitPayments.push({ mode: pair[0], amount: amt });
  });
  var payload = {
    idempotencyKey: currentIdempotencyKey,
    payments: splitPayments.length ? splitPayments : null,
    items: items,
    customerId: selectedCustId ? Number(selectedCustId) : null,
    customer: document.getElementById('customer').value,
    createCustomer: document.getElementById('save-customer').checked,
    phone: document.getElementById('customer-phone').value,
    paymentMode: document.getElementById('payment-mode').value,
    source: document.getElementById('order-source').value,
    salesmanId: document.getElementById('order-salesman').value ? Number(document.getElementById('order-salesman').value) : null,
    deliveryCharge: Number(document.getElementById('delivery-charge').value || 0),
    deliveryDate: document.getElementById('delivery-date').value || '',
    status: document.getElementById('order-status').value,
    coupon: document.getElementById('coupon').value,
    amountReceived: document.getElementById('amount-received').value || null,
    redeemPoints: Number(document.getElementById('redeem-points').value || 0),
    manualDiscount: Number(document.getElementById('manual-discount').value || 0),
    notes: document.getElementById('order-notes').value
  };

  post('/api/orders', payload, function (status, res) {
    if (status === 201 || status === 200) {
      cartQuantities = {};
      clearCartDraft();
      currentIdempotencyKey = newIdempotencyKey();
      document.getElementById('amount-received').value = '';
      document.getElementById('pay-upi').value = '';
      document.getElementById('pay-card').value = '';
      msg.className = 'ok';
      msg.innerHTML = '<strong>Order #' + res.id + ' placed!</strong> Ledger Total: ' + fmtMoney(res.total) +
        ' &middot; <a href="/orders/' + res.id + '/invoice" target="_blank">Open GST Invoice &nearr;</a>';
      loadProducts();
      updateCartPreview();
      loadDashboardSummary();
      loadCustomersDropdown();
    } else {
      msg.className = 'err';
      msg.innerHTML = (res && res.error) ? res.error : 'Order failed';
    }
  });
};

document.getElementById('btn-orders-prev').onclick = function () {
  if (ordersPage > 1) { ordersPage--; loadOrders(); }
};
document.getElementById('btn-orders-next').onclick = function () {
  if (ordersPage < ordersPages) { ordersPage++; loadOrders(); }
};
document.getElementById('btn-filter-orders').onclick = function () {
  ordersPage = 1;
  loadOrders();
};

document.getElementById('btn-reset-orders').onclick = function () {
  document.getElementById('orders-search').value = '';
  document.getElementById('orders-status').value = 'all';
  document.getElementById('orders-from').value = '';
  document.getElementById('orders-to').value = '';
  ordersPage = 1;
  loadOrders();
};

var settleIdemKey = null;
var supplierPayIdemKey = null;
document.getElementById('settle-amount').oninput = function () { settleIdemKey = newIdempotencyKey(); };
document.getElementById('sup-pay').oninput = function () { supplierPayIdemKey = newIdempotencyKey(); };

document.getElementById('btn-record-settlement').onclick = function () {
  var custId = document.getElementById('settle-customer').value;
  var amount = document.getElementById('settle-amount').value; // string from input
  var mode = document.getElementById('settle-mode').value;
  var note = document.getElementById('settle-note').value;
  var khataMsg = document.getElementById('khata-msg');
  if (!settleIdemKey) settleIdemKey = newIdempotencyKey();

  post('/api/customers/' + custId + '/settle', {
    amount: amount,
    mode: mode,
    note: note,
    idempotencyKey: settleIdemKey
  }, function (status, res) {
    if (status === 201 || status === 200) {
      settleIdemKey = newIdempotencyKey();
      khataMsg.className = 'ok';
      khataMsg.textContent = 'Recorded settlement for ' + res.customer.name + '. Updated balance: ' + fmtMoney(res.customer.balance);
      document.getElementById('settle-amount').value = '';
      document.getElementById('settle-note').value = '';
      loadCustomersDropdown();
      loadDashboardSummary();
    } else {
      khataMsg.className = 'err';
      khataMsg.textContent = (res && res.error) ? res.error : 'Failed to record settlement';
    }
  });
};

// Manage tab handlers
document.getElementById('btn-add-product').onclick = function () {
  post('/api/products', {
    name: document.getElementById('np-name').value, sku: document.getElementById('np-sku').value || null,
    category: document.getElementById('np-category').value, hsn: document.getElementById('np-hsn').value,
    unit: document.getElementById('np-unit').value, price: document.getElementById('np-price').value,
    costPrice: document.getElementById('np-cost').value || null, stock: document.getElementById('np-stock').value,
    wholesalePrice: document.getElementById('np-wholesale').value || null, barcode: document.getElementById('np-barcode').value || '', aliases: document.getElementById('np-aliases').value || '',
    mrp: document.getElementById('np-mrp').value || null,
    expiryDate: (function () { var v = document.getElementById('np-expiry').value; if (!v) return ''; var p = v.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; })(),
    offer: (function () { var b = Number(document.getElementById('np-buy').value || 0); var f = Number(document.getElementById('np-free').value || 0); return b > 0 && f > 0 ? { buy: b, free: f } : null; })(),
    reorderLevel: document.getElementById('np-reorder').value
  }, function (s, r) { manageMsg(s < 300, s < 300 ? 'Product added: ' + r.name : (r.error || 'Failed')); if (s < 300) refreshAll(); });
};
document.getElementById('btn-purchase').onclick = function () {
  post('/api/purchases', {
    productId: Number(document.getElementById('pur-product').value), qty: document.getElementById('pur-qty').value,
    unitCost: document.getElementById('pur-cost').value || null, supplier: document.getElementById('pur-supplier').value,
    supplierId: (function () { var v = document.getElementById('rc-supplier').value; return v ? Number(v) : null; })(),
    useContractRate: document.getElementById('pur-use-contract').checked
  }, function (s, r) { manageMsg(s < 300, s < 300 ? 'Purchase recorded at Rs.' + Number(r.purchase.unitCost).toFixed(2) + '. Stock now ' + r.product.stock : (r.error || 'Failed')); if (s < 300) { refreshAll(); loadManage(); } });
};
document.getElementById('btn-add-customer').onclick = function () {
  post('/api/customers', {
    name: document.getElementById('nc-name').value, phone: document.getElementById('nc-phone').value, email: document.getElementById('nc-email').value,
    type: document.getElementById('nc-type').value, gstin: document.getElementById('nc-gstin').value,
    creditLimit: document.getElementById('nc-limit').value, openingBalance: document.getElementById('nc-opening').value,
    dob: (function () { var v = document.getElementById('nc-dob').value; if (!v) return ''; var p = v.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; })(),
    creditDays: document.getElementById('nc-creditdays').value
  }, function (s, r) { manageMsg(s < 300, s < 300 ? 'Customer added: ' + r.name : (r.error || 'Failed')); if (s < 300) refreshAll(); });
};
document.getElementById('btn-expense').onclick = function () {
  post('/api/expenses', {
    category: document.getElementById('exp-category').value, amount: document.getElementById('exp-amount').value,
    description: document.getElementById('exp-desc').value
  }, function (s, r) { manageMsg(s < 300, s < 300 ? 'Expense recorded.' : (r.error || 'Failed')); if (s < 300) { loadManage(); loadDashboardSummary(); } });
};
document.getElementById('btn-backup').onclick = function () {
  window.open('/api/admin/backup?key=' + encodeURIComponent(document.getElementById('admin-key').value), '_blank');
};
document.getElementById('btn-reset-db').onclick = function () {
  if (!confirm('Reset database to starter data? This cannot be undone.')) return;
  post('/api/admin/reset?key=' + encodeURIComponent(document.getElementById('admin-key').value), {}, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Database reset.' : 'Reset failed (check admin key)'); if (s < 300) refreshAll();
  });
};

document.getElementById('btn-add-coupon').onclick = function () {
  var code = document.getElementById('cp-code').value.trim().toUpperCase();
  var payload = {
    code: code, type: document.getElementById('cp-type').value, value: document.getElementById('cp-value').value,
    minOrder: document.getElementById('cp-min').value, maxDiscount: document.getElementById('cp-max').value || null
  };
  post('/api/coupons', payload, function (s, r) {
    if (s === 201) { manageMsg(true, 'Coupon created: ' + code); loadManage(); return; }
    // Already exists in DB -> update it via PUT
    put('/api/coupons/' + encodeURIComponent(code), payload, function (s2) {
      var ok = s2 < 300;
      manageMsg(ok, ok ? 'Coupon updated: ' + code : 'Coupon update failed (config coupons are edited in config.js)');
      if (ok) loadManage();
    });
  });
};

document.getElementById('import-file').onchange = function () {
  var file = this.files && this.files[0];
  var msg = document.getElementById('import-msg');
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function () {
    post('/api/import/products', { csv: String(reader.result) }, function (s, r) {
      msg.textContent = s === 201 ? ('Imported ' + r.created + ' product(s)' + (r.errors.length ? '; errors: ' + r.errors.join(' | ') : '')) : ((r && r.error) || 'Import failed');
      if (s === 201) refreshAll();
    });
  };
  reader.readAsText(file);
};

document.getElementById('btn-day-close').onclick = function () {
  if (!confirm('Record day closing for today?')) return;
  post('/api/reports/day-close', {}, function (s, r) {
    alert(s === 201 ? ('Day closed: ' + r.orders + ' orders, revenue ' + fmtMoney(r.revenue)) : 'Day close failed');
    loadDashboardSummary();
  });
};

window.markNotificationRead = function (id) {
  post('/api/automations/' + id + '/read', {}, function () { loadNotifications(); });
};

window.returnPurchase = function (purchaseId) {
  var qty = prompt('Quantity to return to supplier for purchase #' + purchaseId + ':', '1');
  if (!qty) return;
  post('/api/purchase-returns', { purchaseId: purchaseId, qty: Number(qty), reason: 'Returned from Manage tab' }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Purchase return recorded — payable reduced.' : ((r && r.error) || 'Return failed'));
    if (s < 300) { refreshAll(); loadManage(); loadShiftsAndSuppliers(); }
  });
};
document.getElementById('btn-stock-take').onclick = function () {
  post('/api/stock-takes', { items: [{ id: Number(document.getElementById('st-product').value), physical: Number(document.getElementById('st-physical').value) }] }, function (s, r) {
    manageMsg(s < 300, s < 300 ? ('Stock take recorded. Variance: ' + r.items[0].variance + ' units (system ' + r.items[0].system + ' → physical ' + r.items[0].physical + ').') : ((r && r.error) || 'Stock take failed'));
    if (s < 300) refreshAll();
  });
};
document.getElementById('import-customers-file').onchange = function () {
  var file = this.files && this.files[0];
  var msg = document.getElementById('import-customers-msg');
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function () {
    post('/api/import/customers', { csv: String(reader.result) }, function (s, r) {
      msg.textContent = s === 201 ? ('Imported ' + r.created + ' customer(s)' + (r.errors.length ? '; errors: ' + r.errors.join(' | ') : '')) : ((r && r.error) || 'Import failed');
      if (s === 201) refreshAll();
    });
  };
  reader.readAsText(file);
};

document.getElementById('btn-contract-price').onclick = function () {
  var custId = document.getElementById('cc-customer').value;
  var prodId = document.getElementById('cc-product').value;
  var price = document.getElementById('cc-price').value;
  if (!custId || !prodId) { manageMsg(false, 'Select a customer and product first.'); return; }
  var prices = {};
  prices[prodId] = price === '' ? 0 : Number(price);
  put('/api/customers/' + custId + '/prices', { prices: prices }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Contract price saved.' : ((r && r.error) || 'Failed'));
    if (s < 300) loadCustomersDropdown();
  });
};
document.getElementById('btn-stock-take-bulk').onclick = function () {
  var lines = document.getElementById('st-bulk').value.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
  var items = [];
  var errors = [];
  lines.forEach(function (line) {
    var parts = line.split(/[,;\s]+/);
    var ref = parts[0];
    var qty = Number(parts[1]);
    var prod = allProducts.filter(function (p) { return String(p.sku).toLowerCase() === String(ref).toLowerCase() || String(p.id) === String(ref); })[0];
    if (!prod) { errors.push(ref + '?'); return; }
    if (isNaN(qty) || qty < 0) { errors.push(ref + ' qty?'); return; }
    items.push({ id: prod.id, physical: qty });
  });
  if (!items.length) { manageMsg(false, 'No valid lines. Format per line: SKU,Qty'); return; }
  post('/api/stock-takes', { items: items }, function (s, r) {
    manageMsg(s < 300, s < 300 ? ('Bulk stock take recorded: ' + items.length + ' line(s), ' + r.mismatched + ' mismatched' + (errors.length ? '; skipped: ' + errors.join(', ') : '') + '.') : ((r && r.error) || 'Bulk stock take failed'));
    if (s < 300) refreshAll();
  });
};
function loadContractsAndPlans() {
  get('/api/rate-contracts', function (d) {
    var el = document.getElementById('rate-contracts-list');
    if (el) el.innerHTML = (d || []).map(function (c) {
      return '<div class="cart-mini-item"><span>' + c.supplierName + ' · ' + c.name + '</span><strong>' + fmtMoney(c.rate) + (c.validUntil ? ' (till ' + c.validUntil + ')' : '') + '</strong></div>';
    }).join('') || '<div class="prod-cat">No rate contracts.</div>';
  });
  get('/api/payment-plans', function (d) {
    var el = document.getElementById('plans-list');
    if (!el) return;
    el.innerHTML = (d || []).map(function (p) {
      var s = p.summary || {};
      var act = p.status === 'active' ? ' <button type="button" class="btn btn-ghost btn-sm" onclick="payPlanInstallment(' + p.id + ')">Pay Next</button>' : '';
      return '<div class="settlement-card"><div class="settlement-card-top"><span>Plan #' + p.id + ' · ' + p.customerName + ' · ' + p.status + '</span><span>' + fmtMoney(s.balance) + ' left</span></div>' +
        '<div class="settlement-card-sub">' + (s.paidCount || 0) + '/' + (s.totalCount || p.installments.length) + ' paid' + (s.nextDue ? ' · next due ' + s.nextDue.dueDate + ' (' + fmtMoney(s.nextDue.amount) + ')' : '') + act + '</div></div>';
    }).join('') || '<div class="prod-cat">No payment plans.</div>';
  });
}
window.payPlanInstallment = function (planId) {
  post('/api/payment-plans/' + planId + '/pay', { mode: 'cash' }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Installment paid. Balance left: ' + fmtMoney(r.summary.balance) : ((r && r.error) || 'Payment failed'));
    if (s < 300) loadContractsAndPlans();
  });
};
document.getElementById('btn-rate-contract').onclick = function () {
  var valid = document.getElementById('rc-valid').value;
  post('/api/rate-contracts', {
    supplierId: Number(document.getElementById('rc-supplier').value),
    productId: Number(document.getElementById('rc-product').value),
    rate: document.getElementById('rc-rate').value,
    validUntil: valid ? (function () { var p = valid.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; })() : ''
  }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Rate contract saved.' : ((r && r.error) || 'Failed'));
    if (s < 300) loadContractsAndPlans();
  });
};
document.getElementById('btn-create-plan').onclick = function () {
  var nextDue = document.getElementById('pp-nextdue').value;
  post('/api/payment-plans', {
    customerId: Number(document.getElementById('pp-customer').value),
    total: document.getElementById('pp-total').value,
    installments: document.getElementById('pp-count').value,
    intervalDays: document.getElementById('pp-interval').value,
    nextDue: nextDue ? (function () { var p = nextDue.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; })() : ''
  }, function (s, r) {
    manageMsg(s < 300, s < 300 ? ('Plan #' + r.id + ' created (' + r.installments.length + ' installments).') : ((r && r.error) || 'Plan failed'));
    if (s < 300) loadContractsAndPlans();
  });
};
document.getElementById('btn-wastage').onclick = function () {
  post('/api/wastage', {
    productId: Number(document.getElementById('wg-product').value),
    qty: Number(document.getElementById('wg-qty').value),
    reason: document.getElementById('wg-reason').value || 'Damaged/Expired'
  }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Wastage recorded (value lost ' + fmtMoney(r.wastage.value) + ').' : ((r && r.error) || 'Wastage failed'));
    if (s < 300) refreshAll();
  });
};

// Shop PIN (sent as x-shop-pin header on mutating calls when set server-side)
try {
  var savedPin = sessionStorage.getItem('shopledger-pin');
  if (savedPin) document.getElementById('shop-pin').value = savedPin;
} catch (e) {}
document.getElementById('btn-save-pin').onclick = function () {
  var v = document.getElementById('shop-pin').value;
  try { if (v) sessionStorage.setItem('shopledger-pin', v); else sessionStorage.removeItem('shopledger-pin'); } catch (e) {}
  this.textContent = v ? 'PIN Saved ✓' : 'Unlock';
  refreshCurrentUser();
};
document.getElementById('btn-add-user').onclick = function () {
  post('/api/users', { name: document.getElementById('user-name').value, pin: document.getElementById('user-pin').value, role: document.getElementById('user-role').value }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'User added: ' + r.name + ' (' + r.role + ')' : ((r && r.error) || 'Add failed (admin PIN required)'));
    document.getElementById('user-pin').value = '';
    if (s < 300) loadUsersAndBackups();
  });
};
document.getElementById('btn-create-po').onclick = function () {
  var sid = document.getElementById('po-supplier').value;
  post('/api/purchase-orders/from-suggestions', sid ? { supplierId: Number(sid) } : {}, function (s, r) {
    manageMsg(s < 300, s < 300 ? ('Draft PO #' + r.id + ' created (' + r.lines.length + ' lines, ' + fmtMoney(r.total) + ').') : ((r && r.error) || 'PO creation failed'));
    if (s < 300) loadPurchaseOrders();
  });
};
document.getElementById('btn-archive-orders').onclick = function () {
  var before = prompt('Archive completed/cancelled orders before this date (YYYY-MM-DD):', '2023-01-01');
  if (!before) return;
  if (!confirm('Move old orders to the archive? They leave the order list but totals/reports keep archived counts separate.')) return;
  var key = document.getElementById('admin-key').value || '';
  post('/api/admin/archive?key=' + encodeURIComponent(key), { before: before }, function (s, r) {
    manageMsg(s < 300, s < 300 ? ('Archived ' + r.archived + ' order(s); ' + r.remaining + ' remain.') : ((r && r.error) || 'Archive failed (check admin key)'));
    if (s < 300) { loadOrders(); loadDashboardSummary(); }
  });
};
document.getElementById('btn-create-backup').onclick = function () {
  var key = document.getElementById('admin-key').value || '';
  post('/api/admin/backups?key=' + encodeURIComponent(key), {}, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Snapshot created: ' + r.name : ((r && r.error) || 'Backup failed (check admin key)'));
    if (s < 300) loadUsersAndBackups();
  });
};

// Shop settings (Manage tab)
get('/api/settings', function (d) {
  if (!d || !d.shop) return;
  var s = d.shop;
  if (document.getElementById('set-name')) document.getElementById('set-name').value = s.name || '';
  if (document.getElementById('set-phone')) document.getElementById('set-phone').value = s.phone || '';
  if (document.getElementById('set-gstin')) document.getElementById('set-gstin').value = s.gstin || '';
  if (document.getElementById('set-address')) document.getElementById('set-address').value = s.address || '';
  if (document.getElementById('set-upi')) document.getElementById('set-upi').value = s.upiId || '';
  if (document.getElementById('set-prefix')) document.getElementById('set-prefix').value = s.invoicePrefix || '';
  if (document.getElementById('set-commission')) document.getElementById('set-commission').value = s.commissionPercent || '';
  if (document.getElementById('set-receiptwidth')) document.getElementById('set-receiptwidth').value = s.receiptWidth === '58mm' ? '58mm' : '80mm';
  if (document.getElementById('set-minorder')) document.getElementById('set-minorder').value = s.minOrderValue || '';
  if (document.getElementById('set-freedelivery')) document.getElementById('set-freedelivery').value = s.freeDeliveryAbove || '';
});
document.getElementById('btn-save-settings').onclick = function () {
  put('/api/settings', {
    name: document.getElementById('set-name').value, phone: document.getElementById('set-phone').value,
    gstin: document.getElementById('set-gstin').value, address: document.getElementById('set-address').value,
    upiId: document.getElementById('set-upi').value,
    invoicePrefix: document.getElementById('set-prefix').value,
    commissionPercent: document.getElementById('set-commission').value,
    receiptWidth: document.getElementById('set-receiptwidth').value,
    minOrderValue: document.getElementById('set-minorder').value,
    freeDeliveryAbove: document.getElementById('set-freedelivery').value
  }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Shop settings saved (invoices/receipts updated).' : ((r && r.error) || 'Settings failed'));
    loadDashboardSummary();
  });
};

document.getElementById('btn-hold-bill').onclick = function () {
  var items = getSelectedCartItems();
  var msg = document.getElementById('msg');
  if (!items.length) { msg.className = 'err'; msg.innerHTML = 'Add items before holding the bill.'; return; }
  var custId = document.getElementById('customer-select').value;
  post('/api/held-bills', {
    items: items, customerId: custId ? Number(custId) : null,
    customer: document.getElementById('customer').value || 'Walk-in',
    paymentMode: document.getElementById('payment-mode').value,
    coupon: document.getElementById('coupon').value, notes: document.getElementById('order-notes').value
  }, function (s, r) {
    msg.className = s === 201 ? 'ok' : 'err';
    msg.innerHTML = s === 201 ? ('Bill held (#' + r.id + '). You can recall it anytime.') : ((r && r.error) || 'Hold failed');
    if (s === 201) loadHeldBills();
  });
};
loadHeldBills();

document.getElementById('btn-open-shift').onclick = function () {
  post('/api/shifts/open', { cashier: document.getElementById('shift-cashier').value, openingCash: document.getElementById('shift-opening').value }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Shift opened.' : ((r && r.error) || 'Failed'));
    loadShiftsAndSuppliers();
  });
};
function computeDenominations() {
  var total = 0;
  var inputs = document.querySelectorAll('#denom-row input[data-denom]');
  for (var i = 0; i < inputs.length; i++) {
    total += Number(inputs[i].getAttribute('data-denom')) * Number(inputs[i].value || 0);
  }
  document.getElementById('denom-total').textContent = fmtMoney(total);
  return total;
}
document.getElementById('denom-row').addEventListener('input', computeDenominations);
document.getElementById('btn-use-denom').onclick = function () {
  document.getElementById('shift-counted').value = computeDenominations();
};
document.getElementById('btn-close-shift').onclick = function () {
  post('/api/shifts/close', { countedCash: document.getElementById('shift-counted').value || null }, function (s, r) {
    manageMsg(s < 300, s < 300 ? ('Shift closed. Expected ' + fmtMoney(r.expectedCash) + ', variance ' + fmtMoney(r.variance || 0) + '.') : ((r && r.error) || 'Failed'));
    loadShiftsAndSuppliers();
  });
};
document.getElementById('btn-add-supplier').onclick = function () {
  post('/api/suppliers', { name: document.getElementById('sup-name').value, phone: document.getElementById('sup-phone').value, email: document.getElementById('sup-email').value, gstin: document.getElementById('sup-gstin').value }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Supplier added: ' + r.name : ((r && r.error) || 'Failed'));
    if (s < 300) loadShiftsAndSuppliers();
  });
};
document.getElementById('btn-pay-supplier').onclick = function () {
  var sid = document.getElementById('sup-select').value;
  if (!supplierPayIdemKey) supplierPayIdemKey = newIdempotencyKey();
  post('/api/suppliers/' + sid + '/payments', { amount: document.getElementById('sup-pay').value, mode: 'cash', idempotencyKey: supplierPayIdemKey }, function (s, r) {
    manageMsg(s < 300, s < 300 ? 'Supplier payment recorded.' : ((r && r.error) || 'Failed — select a supplier first'));
    if (s < 300) { supplierPayIdemKey = newIdempotencyKey(); document.getElementById('sup-pay').value = ''; loadShiftsAndSuppliers(); loadDashboardSummary(); }
  });
};

// Barcode scanner wedge: fast keystrokes (<60ms apart) ending in Enter are treated as a scan.
(function () {
  var buf = '', last = 0;
  document.addEventListener('keydown', function (e) {
    var tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    var now = Date.now();
    if (e.key === 'Enter') {
      if (buf.length >= 3 && now - last < 200) {
        var code = buf.trim();
        var p = allProducts.filter(function (x) { return String(x.barcode) === code || String(x.sku).toLowerCase() === code.toLowerCase(); })[0];
        if (p) {
          cartQuantities[p.id] = (cartQuantities[p.id] || 0) + 1;
          renderCatalogTable(); updateCartPreview();
          var m = document.getElementById('msg');
          m.className = 'ok'; m.textContent = 'Scanned: ' + p.name;
        }
      }
      buf = ''; last = 0; return;
    }
    if (e.key.length === 1) {
      if (now - last > 60) buf = '';
      buf += e.key; last = now;
    }
  });
})();

// PWA service worker (progressive enhancement)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); });
}

// Idle PIN lock: clear the saved PIN after 15 minutes of inactivity.
(function () {
  var timer = null;
  function reset() {
    clearTimeout(timer);
    var hasPin = false;
    try { hasPin = !!sessionStorage.getItem('shopledger-pin'); } catch (e) {}
    if (!hasPin) return;
    timer = setTimeout(function () {
      try { sessionStorage.removeItem('shopledger-pin'); } catch (e) {}
      location.reload();
    }, 15 * 60 * 1000);
  }
  ['mousedown', 'keydown', 'touchstart'].forEach(function (ev) {
    document.addEventListener(ev, reset, { passive: true });
  });
  reset();
})();

// Restore autosaved cart draft
try {
  var draft = JSON.parse(localStorage.getItem('shopledger-cart') || '{}');
  Object.keys(draft).forEach(function (k) { var v = parseInt(draft[k], 10); if (v > 0) cartQuantities[k] = v; });
} catch (e) {}
refreshCurrentUser();

// Initial boot
loadProducts();
loadCustomersDropdown();
loadDashboardSummary();
loadGstReconciliation();
