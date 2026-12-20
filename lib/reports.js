var inventory = require('./inventory');
var ledger = require('./ledger');
var invoice = require('./invoice');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

exports.getDashboardSummary = function (db) {
  var orders = db.orders || [];
  var activeOrders = orders.filter(function (o) {
    return (o.status || 'completed') !== 'cancelled';
  });

  var grossRevenue = 0;
  var totalTaxCollected = 0;
  var totalDiscountGiven = 0;
  var pendingCount = 0;
  var cancelledCount = 0;

  for (var i = 0; i < orders.length; i++) {
    var o = orders[i];
    if (o.status === 'cancelled') {
      cancelledCount++;
      continue;
    }
    if (o.status === 'pending') {
      pendingCount++;
    }
    grossRevenue += Number(o.total || 0);
    totalTaxCollected += Number(o.tax || 0);
    totalDiscountGiven += Number(o.discount || 0);
  }

  var customers = ledger.listCustomers(db);
  var totalKhataReceivable = 0;
  for (var j = 0; j < customers.length; j++) {
    totalKhataReceivable += Number(customers[j].balance || 0);
  }

  var invSummary = inventory.summarize(db.products || []);
  var recon = exports.getGstReconciliation(db);

  return {
    grossRevenue: round2(grossRevenue),
    totalTaxCollected: round2(totalTaxCollected),
    totalDiscountGiven: round2(totalDiscountGiven),
    totalOrders: orders.length,
    activeOrdersCount: activeOrders.length,
    pendingCount: pendingCount,
    cancelledCount: cancelledCount,
    totalKhataReceivable: round2(totalKhataReceivable),
    inventory: invSummary,
    lowStock: inventory.lowStock(db.products || []),
    expensesTotal: round2((db.expenses || []).reduce(function (s, e) { return s + Number(e.amount || 0); }, 0)),
    purchasesTotal: round2((db.purchases || []).reduce(function (s, p) { return s + Number(p.total || 0); }, 0)),
    returnsTotal: round2((db.returns || []).reduce(function (s, r) { return s + Number(r.amount || 0); }, 0)),
    reconciliationMismatchCount: recon.mismatchCount,
    reconciliationTotalDelta: recon.totalDelta
  };
};

// Compares stored Order Ledger figures (pricing.js) against Accountant Invoice figures (invoice.js)
exports.getGstReconciliation = function (db) {
  var orders = db.orders || [];
  var rows = [];
  var mismatchCount = 0;
  var totalDelta = 0;

  for (var i = 0; i < orders.length; i++) {
    var o = orders[i];
    if (o.status === 'cancelled') continue;

    var inv = invoice.computeInvoiceFigures(o);
    var delta = round2(inv.total - Number(o.total || 0));
    var taxDelta = round2(inv.tax - Number(o.tax || 0));
    var matched = Math.abs(delta) < 0.01 && Math.abs(taxDelta) < 0.01;

    if (!matched) {
      mismatchCount++;
      totalDelta = round2(totalDelta + Math.abs(delta));
    }

    rows.push({
      orderId: o.id,
      date: o.date,
      customer: o.customer || 'Walk-in',
      coupon: o.coupon || '',
      ledgerSubtotal: round2(o.subtotal),
      ledgerDiscount: round2(o.discount),
      ledgerTax: round2(o.tax),
      ledgerTotal: round2(o.total),
      invoiceDiscount: inv.discount,
      invoiceTax: inv.tax,
      invoiceTotal: inv.total,
      delta: delta,
      matched: matched
    });
  }

  return {
    totalChecked: rows.length,
    mismatchCount: mismatchCount,
    totalDelta: totalDelta,
    rows: rows
  };
};

function activeOrders(db) {
  return (db.orders || []).filter(function (o) { return o.status !== 'cancelled'; });
}

exports.getAnalytics = function (db) {
  var orders = activeOrders(db);
  var byDay = {};
  var byPayment = {};
  var byCategory = {};
  var byProduct = {};
  var gstBySlab = {};
  var totalTax = 0, totalDiscount = 0, totalRevenue = 0, totalUnits = 0;
  var productById = {};
  (db.products || []).forEach(function (p) { productById[p.id] = p; });
  var tax = require('./tax');

  orders.forEach(function (o) {
    totalRevenue = round2(totalRevenue + Number(o.total || 0));
    totalTax = round2(totalTax + Number(o.tax || 0));
    totalDiscount = round2(totalDiscount + Number(o.discount || 0));
    byDay[o.date] = round2((byDay[o.date] || 0) + Number(o.total || 0));
    var mode = o.paymentMode || 'cash';
    byPayment[mode] = round2((byPayment[mode] || 0) + Number(o.total || 0));
    (o.items || []).forEach(function (it) {
      totalUnits += Number(it.qty || 0);
      var prod = productById[it.id];
      var cat = (prod && prod.category) || 'General';
      byCategory[cat] = round2((byCategory[cat] || 0) + Number(it.price || 0) * Number(it.qty || 0));
      var key = it.sku || it.name;
      if (!byProduct[key]) byProduct[key] = { sku: it.sku || '', name: it.name, qty: 0, revenue: 0 };
      byProduct[key].qty += Number(it.qty || 0);
      byProduct[key].revenue = round2(byProduct[key].revenue + Number(it.price || 0) * Number(it.qty || 0));
      var slab = tax.getSlabPercent(it) + '%';
      var lineTaxable = Number(it.price || 0) * Number(it.qty || 0);
      if (!gstBySlab[slab]) gstBySlab[slab] = { slab: slab, taxable: 0, tax: 0 };
      // Approximate per-slab tax on stored line gross (pre-discount apportionment ignored for summary)
      gstBySlab[slab].taxable = round2(gstBySlab[slab].taxable + lineTaxable);
      gstBySlab[slab].tax = round2(gstBySlab[slab].tax + lineTaxable * tax.getRateForItem(it));
    });
  });

  var topProducts = Object.keys(byProduct).map(function (k) { return byProduct[k]; })
    .sort(function (a, b) { return b.revenue - a.revenue; }).slice(0, 10);
  var salesByDay = Object.keys(byDay).map(function (d) { return { date: d, revenue: byDay[d] }; })
    .sort(function (a, b) { return require('./dates').comparableKey(a.date) < require('./dates').comparableKey(b.date) ? -1 : 1; });
  var expensesTotal = (db.expenses || []).reduce(function (s, e) { return round2(s + Number(e.amount || 0)); }, 0);
  var purchasesTotal = (db.purchases || []).reduce(function (s, p) { return round2(s + Number(p.total || 0)); }, 0);
  var returnsTotal = (db.returns || []).reduce(function (s, r) { return round2(s + Number(r.amount || 0)); }, 0);

  return {
    totalRevenue: totalRevenue, totalTax: totalTax, totalDiscount: totalDiscount,
    totalUnits: totalUnits, orderCount: orders.length,
    avgOrderValue: orders.length ? round2(totalRevenue / orders.length) : 0,
    salesByDay: salesByDay,
    salesByPayment: byPayment,
    salesByCategory: byCategory,
    gstBySlab: Object.keys(gstBySlab).map(function (k) { return gstBySlab[k]; }).sort(function (a, b) { return parseFloat(a.slab) - parseFloat(b.slab); }),
    topProducts: topProducts,
    lowStock: inventory.lowStock(db.products || []),
    expensesTotal: expensesTotal, purchasesTotal: purchasesTotal, returnsTotal: returnsTotal,
    estimatedProfit: round2(totalRevenue - purchasesTotal - expensesTotal - returnsTotal)
  };
};

exports.toCsv = function (headers, rows) {
  function cell(v) {
    var s = v == null ? '' : String(v);
    if (s.indexOf(',') !== -1 || s.indexOf('"') !== -1 || s.indexOf('\n') !== -1) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }
  var lines = [headers.join(',')];
  rows.forEach(function (r) { lines.push(r.map(cell).join(',')); });
  return lines.join('\n');
};
