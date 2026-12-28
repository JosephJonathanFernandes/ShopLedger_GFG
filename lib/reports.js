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
    if (o.status === 'pending' || o.status === 'dispatched') {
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

    var inv = invoice.computeInvoiceFigures(o, db);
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

function inRange(order, opts) {
  if (!opts) return true;
  var dates = require('./dates');
  if (opts.from && dates.comparableKey(order.date) < dates.comparableKey(opts.from)) return false;
  if (opts.to && dates.comparableKey(order.date) > dates.comparableKey(opts.to)) return false;
  return true;
}

exports.getAnalytics = function (db, opts) {
  var orders = activeOrders(db).filter(function (o) { return inRange(o, opts); });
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
    if (Array.isArray(o.payments) && o.payments.length) {
      o.payments.forEach(function (p) {
        byPayment[p.mode] = round2((byPayment[p.mode] || 0) + Number(p.amount || 0));
      });
    } else {
      var mode = o.paymentMode || 'cash';
      byPayment[mode] = round2((byPayment[mode] || 0) + Number(o.total || 0));
    }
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

// GST filing summary for a period: per-slab + per-HSN taxable value, tax,
// CGST/SGST split, computed through the same pricing engine as checkout.
exports.getGstReport = function (db, opts) {
  var pricing = require('./pricing');
  var dates = require('./dates');
  var list = activeOrders(db).filter(function (o) { return inRange(o, opts); });
  var bySlab = {};
  var byHsn = {};
  var totalTaxable = 0, totalTax = 0, totalCgst = 0, totalSgst = 0, totalIgst = 0, discountTotal = 0;
  list.forEach(function (o) {
    var totals = pricing.computeTotals(o.items || [], o.coupon, db, 0, { interstate: !!o.interstate });
    totalTaxable = round2(totalTaxable + totals.taxable);
    totalTax = round2(totalTax + totals.tax);
    totalCgst = round2(totalCgst + totals.cgst);
    totalSgst = round2(totalSgst + totals.sgst);
    totalIgst = round2(totalIgst + (totals.igst || 0));
    discountTotal = round2(discountTotal + totals.discount);
    totals.lines.forEach(function (line) {
      var slabKey = line.gstPercent + '%';
      if (!bySlab[slabKey]) bySlab[slabKey] = { slab: slabKey, taxable: 0, tax: 0, cgst: 0, sgst: 0, igst: 0 };
      bySlab[slabKey].taxable = round2(bySlab[slabKey].taxable + line.taxable);
      bySlab[slabKey].tax = round2(bySlab[slabKey].tax + line.tax);
      if (totals.interstate) {
        bySlab[slabKey].igst = round2(bySlab[slabKey].igst + line.tax);
      } else {
        var split = require('./tax').splitCgstSgst(line.tax);
        bySlab[slabKey].cgst = round2(bySlab[slabKey].cgst + split.cgst);
        bySlab[slabKey].sgst = round2(bySlab[slabKey].sgst + split.sgst);
      }
      var hsn = line.hsn || '-';
      if (!byHsn[hsn]) byHsn[hsn] = { hsn: hsn, gstPercent: line.gstPercent, taxable: 0, tax: 0 };
      byHsn[hsn].taxable = round2(byHsn[hsn].taxable + line.taxable);
      byHsn[hsn].tax = round2(byHsn[hsn].tax + line.tax);
    });
  });
  return {
    from: (opts && opts.from) || null,
    to: (opts && opts.to) || null,
    fiscalYear: dates.getFiscalYear((opts && opts.from) || dates.today()),
    orderCount: list.length,
    taxableValue: totalTaxable,
    totalTax: totalTax, cgst: totalCgst, sgst: totalSgst, igst: totalIgst,
    discountTotal: discountTotal,
    bySlab: Object.keys(bySlab).map(function (k) { return bySlab[k]; }).sort(function (a, b) { return parseFloat(a.slab) - parseFloat(b.slab); }),
    byHsn: Object.keys(byHsn).map(function (k) { return byHsn[k]; }).sort(function (a, b) { return a.hsn < b.hsn ? -1 : 1; })
  };
};

// Stock movement ledger derived from orders (out), purchases (in), returns (in).
exports.getStockLedger = function (db) {
  var movements = [];
  (db.purchases || []).forEach(function (p) {
    movements.push({ date: p.date, productId: p.productId, sku: p.sku, name: p.name, kind: 'purchase', qty: Number(p.qty || 0), ref: 'Purchase #' + p.id });
  });
  (db.orders || []).forEach(function (o) {
    var kind = o.status === 'cancelled' ? 'order_cancelled_in' : 'order_out';
    (o.items || []).forEach(function (it) {
      movements.push({
        date: o.date, productId: it.id, sku: it.sku, name: it.name, kind: kind,
        qty: kind === 'order_out' ? -Number(it.qty || 0) : Number(it.qty || 0),
        ref: 'Order #' + o.id
      });
    });
  });
  (db.returns || []).forEach(function (r) {
    (r.items || []).forEach(function (it) {
      movements.push({ date: r.date, productId: it.id != null ? it.id : it.productId, sku: it.sku || '', name: it.name || '', kind: 'return_in', qty: Number(it.qty || 0), ref: 'Return #' + r.id + ' (Order #' + r.orderId + ')' });
    });
  });
  var dates = require('./dates');
  movements.sort(function (a, b) {
    var ka = dates.comparableKey(a.date), kb = dates.comparableKey(b.date);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  var byProduct = {};
  movements.forEach(function (m) {
    var key = m.productId;
    if (!byProduct[key]) byProduct[key] = { productId: key, name: m.name, sku: m.sku, netMovement: 0, movements: 0 };
    byProduct[key].netMovement += Number(m.qty || 0);
    byProduct[key].movements++;
  });
  // Attach current stock for reconciliation against derived movement.
  Object.keys(byProduct).forEach(function (k) {
    var p = (db.products || []).filter(function (x) { return String(x.id) === String(k); })[0];
    byProduct[k].currentStock = p ? p.stock : null;
  });
  return { movements: movements, byProduct: Object.keys(byProduct).map(function (k) { return byProduct[k]; }) };
};

// Profit & loss for a period. COGS uses product costPrice where known.
exports.getPnL = function (db, opts) {
  opts = opts || {};
  var pricing = require('./pricing');
  var dates = require('./dates');
  var list = activeOrders(db).filter(function (o) { return inRange(o, opts); });
  var productById = {};
  (db.products || []).forEach(function (p) { productById[p.id] = p; });
  var netSales = 0, tax = 0, cogs = 0, unknownCostQty = 0, grossRevenue = 0;
  list.forEach(function (o) {
    var totals = pricing.computeTotals(o.items || [], o.coupon, db);
    netSales = round2(netSales + totals.taxable);
    tax = round2(tax + totals.tax);
    grossRevenue = round2(grossRevenue + Number(o.total || 0));
    (o.items || []).forEach(function (it) {
      var prod = productById[it.id];
      var cost = it.costPrice != null ? Number(it.costPrice) : (prod && prod.costPrice != null ? Number(prod.costPrice) : null);
      if (cost == null) unknownCostQty += Number(it.qty || 0);
      else cogs = round2(cogs + cost * Number(it.qty || 0));
    });
  });
  function inExpenseRange(e) {
    if (opts.from && dates.comparableKey(e.date) < dates.comparableKey(opts.from)) return false;
    if (opts.to && dates.comparableKey(e.date) > dates.comparableKey(opts.to)) return false;
    return true;
  }
  var expenses = (db.expenses || []).filter(inExpenseRange);
  var expensesTotal = round2(expenses.reduce(function (s, e) { return s + Number(e.amount || 0); }, 0));
  var returns = (db.returns || []).filter(inExpenseRange);
  var returnsTotal = round2(returns.reduce(function (s, r) { return s + Number(r.amount || 0); }, 0));
  var grossProfit = round2(netSales - cogs);
  return {
    from: opts.from || null, to: opts.to || null,
    orderCount: list.length, grossRevenue: grossRevenue,
    netSalesExclTax: netSales, taxCollected: tax,
    cogs: cogs, unknownCostQty: unknownCostQty,
    grossProfit: grossProfit,
    grossMarginPercent: netSales ? round2(grossProfit / netSales * 100) : 0,
    expensesTotal: expensesTotal, returnsTotal: returnsTotal,
    netProfit: round2(grossProfit - expensesTotal - returnsTotal)
  };
};

// Inventory valuation at cost (fallback: sell price, flagged) and at sell price.
exports.getInventoryValuation = function (db) {
  var byCategory = {};
  var totalCost = 0, totalSell = 0, unknownCostSkus = 0;
  var rows = (db.products || []).map(function (p) {
    var hasCost = p.costPrice != null;
    if (!hasCost) unknownCostSkus++;
    var unitCost = hasCost ? Number(p.costPrice) : Number(p.price || 0);
    var costValue = round2(Number(p.stock || 0) * unitCost);
    var sellValue = round2(Number(p.stock || 0) * Number(p.price || 0));
    totalCost = round2(totalCost + costValue);
    totalSell = round2(totalSell + sellValue);
    var cat = p.category || 'General';
    if (!byCategory[cat]) byCategory[cat] = { category: cat, costValue: 0, sellValue: 0, skus: 0, units: 0 };
    byCategory[cat].costValue = round2(byCategory[cat].costValue + costValue);
    byCategory[cat].sellValue = round2(byCategory[cat].sellValue + sellValue);
    byCategory[cat].skus++;
    byCategory[cat].units += Number(p.stock || 0);
    return {
      id: p.id, sku: p.sku, name: p.name, category: cat,
      stock: Number(p.stock || 0), reserved: Number(p.reserved || 0),
      unitCost: unitCost, costKnown: hasCost,
      costValue: costValue, sellValue: sellValue,
      potentialProfit: round2(sellValue - costValue)
    };
  }).sort(function (a, b) { return b.sellValue - a.sellValue; });
  return {
    totalAtCost: totalCost, totalAtSellPrice: totalSell,
    potentialProfit: round2(totalSell - totalCost),
    unknownCostSkus: unknownCostSkus, rows: rows,
    byCategory: Object.keys(byCategory).map(function (k) { return byCategory[k]; })
  };
};

// Products with no sale in the last N days (or never sold), worst first.
exports.getDeadStock = function (db, days) {
  var within = days == null ? 90 : Number(days);
  var dates = require('./dates');
  var lastSale = {};
  (db.orders || []).forEach(function (o) {
    if (o.status === 'cancelled') return;
    (o.items || []).forEach(function (it) {
      var key = String(it.id);
      if (!lastSale[key] || dates.comparableKey(o.date) > dates.comparableKey(lastSale[key])) lastSale[key] = o.date;
    });
  });
  var rows = (db.products || []).map(function (p) {
    var last = lastSale[String(p.id)] || null;
    var daysSince = last ? dates.daysBetween(last) : null;
    return {
      id: p.id, sku: p.sku, name: p.name, category: p.category || 'General',
      stock: Number(p.stock || 0), reserved: Number(p.reserved || 0),
      sellable: inventory.getSellableStock(p),
      price: Number(p.price || 0),
      stockValue: round2(Number(p.stock || 0) * Number(p.price || 0)),
      lastSaleDate: last, daysSinceSale: daysSince,
      neverSold: !last
    };
  }).filter(function (r) {
    return r.sellable > 0 && (r.neverSold || r.daysSinceSale >= within);
  }).sort(function (a, b) { return b.stockValue - a.stockValue; });
  return { withinDays: within, count: rows.length, stuckValue: round2(rows.reduce(function (s, r) { return s + r.stockValue; }, 0)), rows: rows };
};

// Khata receivables aged by oldest outstanding Khata order.
exports.getKhataAging = function (db) {
  var dates = require('./dates');
  var buckets = { '0-30': { count: 0, amount: 0 }, '31-60': { count: 0, amount: 0 }, '61-90': { count: 0, amount: 0 }, '90+': { count: 0, amount: 0 } };
  var rows = ledger.listCustomers(db).filter(function (c) { return c.balance > 0; }).map(function (c) {
    var oldest = null;
    (db.orders || []).forEach(function (o) {
      if (String(o.customerId) === String(c.id) && o.paymentMode === 'khata' && o.status !== 'cancelled') {
        if (!oldest || dates.comparableKey(o.date) < dates.comparableKey(oldest)) oldest = o.date;
      }
    });
    var days = oldest ? dates.daysBetween(oldest) : null;
    var bucket = days == null ? '90+' : days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+';
    buckets[bucket].count++;
    buckets[bucket].amount = round2(buckets[bucket].amount + Number(c.balance || 0));
    var creditDays = c.creditDays != null ? Number(c.creditDays) : 30;
    var dueDate = null;
    if (oldest) {
      var parts = dates.normalizeDateKey(oldest).split('/');
      var due = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]) + creditDays);
      dueDate = dates.pad2(due.getDate()) + '/' + dates.pad2(due.getMonth() + 1) + '/' + due.getFullYear();
    }
    var overdue = dueDate ? dates.daysBetween(dueDate) > 0 : false;
    return { customerId: c.id, name: c.name, balance: c.balance, creditLimit: c.creditLimit, creditDays: creditDays, oldestKhataOrderDate: oldest, daysOutstanding: days, dueDate: dueDate, overdue: overdue, bucket: bucket };
  }).sort(function (a, b) { return b.balance - a.balance; });
  return { buckets: buckets, totalDue: round2(rows.reduce(function (s, r) { return s + r.balance; }, 0)), rows: rows };
};

// GSTR-1 B2B rows: one row per invoice per GST slab, for orders whose
// customer has a GSTIN (snapshotted on the order, falling back to the
// customer record for older orders).
exports.getGstr1 = function (db, opts) {
  var pricing = require('./pricing');
  var taxLib = require('./tax');
  var config = require('../config');
  var list = activeOrders(db).filter(function (o) { return inRange(o, opts); });
  var customerById = {};
  (db.customers || []).forEach(function (c) { customerById[String(c.id)] = c; });
  var rows = [];
  var totalTaxable = 0, totalTax = 0;
  list.forEach(function (o) {
    var cust = o.customerId ? customerById[String(o.customerId)] : null;
    var gstin = String(o.gstin || (cust && cust.gstin) || '').trim().toUpperCase();
    if (!gstin) return;
    var shopStateG = String(config.shop.stateCode || '').match(/^\d{2}/);
    var interstateG = !!o.interstate || (shopStateG && gstin.slice(0, 2) !== shopStateG[0]);
    var totals = pricing.computeTotals(o.items || [], o.coupon, db, 0, { interstate: interstateG });
    var bySlab = {};
    totals.lines.forEach(function (line) {
      var key = String(line.gstPercent);
      if (!bySlab[key]) bySlab[key] = { rate: line.gstPercent, taxable: 0, tax: 0 };
      bySlab[key].taxable = round2(bySlab[key].taxable + line.taxable);
      bySlab[key].tax = round2(bySlab[key].tax + line.tax);
    });
    Object.keys(bySlab).forEach(function (k) {
      var s = bySlab[k];
      var split = interstateG ? { cgst: 0, sgst: 0, igst: s.tax } : taxLib.splitCgstSgst(s.tax);
      if (!('igst' in split)) split.igst = 0;
      totalTaxable = round2(totalTaxable + s.taxable);
      totalTax = round2(totalTax + s.tax);
      rows.push({
        invoiceNo: (config.shop.invoicePrefix || 'INV-') + o.id,
        invoiceDate: o.date,
        customer: o.customer || 'Walk-in',
        gstin: gstin,
        placeOfSupply: gstin.slice(0, 2),
        rate: s.rate,
        taxableValue: s.taxable,
        taxAmount: s.tax,
        cgst: split.cgst,
        sgst: split.sgst,
        igst: split.igst
      });
    });
  });
  return { rows: rows, invoiceCount: new Set(rows.map(function (r) { return r.invoiceNo; })).size, taxableValue: totalTaxable, totalTax: totalTax };
};

// Sales commission by staff user (order.createdBy), on gross bill value.
exports.getCommission = function (db, opts) {
  var config = require('../config');
  var rate = Number(config.shop.commissionPercent || 0);
  var byUser = {};
  activeOrders(db).filter(function (o) { return inRange(o, opts); }).forEach(function (o) {
    var user = o.createdBy || 'Unknown';
    if (!byUser[user]) byUser[user] = { user: user, orders: 0, grossTotal: 0, commission: 0 };
    byUser[user].orders++;
    byUser[user].grossTotal = round2(byUser[user].grossTotal + Number(o.total || 0));
  });
  var rows = Object.keys(byUser).map(function (k) {
    var r = byUser[k];
    r.commission = round2(r.grossTotal * rate / 100);
    return r;
  }).sort(function (a, b) { return b.grossTotal - a.grossTotal; });
  return {
    ratePercent: rate,
    totalCommission: round2(rows.reduce(function (s, r) { return s + r.commission; }, 0)),
    rows: rows
  };
};

// Chronological cash book: cash sales in, cash settlements in, cash expenses
// and supplier payments out. Khata orders contribute only via their cash
// part-payment settlement entries (avoids double counting).
exports.getCashBook = function (db, opts) {
  var dates = require('./dates');
  var manageLib = require('./manage');
  var entries = [];
  var seq = 0;
  function inR(d) { return inRange({ date: d }, opts); }
  (db.orders || []).forEach(function (o) {
    if (o.status === 'cancelled' || o.paymentMode === 'khata' || !inR(o.date)) return;
    var cash = manageLib.cashPortion(o);
    if (cash > 0) entries.push({ date: o.date, ts: o.createdAt || '', seq: seq++, particulars: 'Cash sale Order #' + o.id + ' (' + (o.customer || 'Walk-in') + ')', cashIn: round2(cash), cashOut: 0 });
  });
  (db.settlements || []).forEach(function (s) {
    if ((s.mode || 'cash') !== 'cash' || !inR(s.date)) return;
    entries.push({ date: s.date, ts: '', seq: seq++, particulars: 'Khata settlement #' + s.id + ' (' + s.customerName + ')', cashIn: round2(Number(s.amount || 0)), cashOut: 0 });
  });
  (db.expenses || []).forEach(function (e) {
    if ((e.mode || 'cash') !== 'cash' || !inR(e.date)) return;
    entries.push({ date: e.date, ts: e.ts || '', seq: seq++, particulars: 'Expense: ' + e.description, cashIn: 0, cashOut: round2(Number(e.amount || 0)) });
  });
  (db.supplierPayments || []).forEach(function (p) {
    if ((p.mode || 'cash') !== 'cash' || !inR(p.date)) return;
    entries.push({ date: p.date, ts: p.ts || '', seq: seq++, particulars: 'Supplier payment: ' + p.supplierName, cashIn: 0, cashOut: round2(Number(p.amount || 0)) });
  });
  entries.sort(function (a, b) {
    var ka = dates.comparableKey(a.date), kb = dates.comparableKey(b.date);
    if (ka !== kb) return ka < kb ? -1 : 1;
    if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
    return a.seq - b.seq;
  });
  var balance = 0, totalIn = 0, totalOut = 0;
  entries.forEach(function (e) {
    totalIn = round2(totalIn + e.cashIn);
    totalOut = round2(totalOut + e.cashOut);
    balance = round2(balance + e.cashIn - e.cashOut);
    e.balance = balance;
  });
  return { entries: entries, totalIn: totalIn, totalOut: totalOut, closingBalance: balance };
};

// Delivery payout summary grouped by assignee (dispatched/completed orders).
exports.getDispatchReport = function (db, opts) {
  var byPerson = {};
  (db.orders || []).forEach(function (o) {
    if (o.status !== 'dispatched' && o.status !== 'completed') return;
    if (!o.dispatchedTo && !o.dispatchedAt) return;
    if (!inRange(o, opts)) return;
    var who = o.dispatchedTo || 'Unassigned';
    if (!byPerson[who]) byPerson[who] = { assignedTo: who, orders: 0, grossTotal: 0, deliveryCharges: 0 };
    byPerson[who].orders++;
    byPerson[who].grossTotal = round2(byPerson[who].grossTotal + Number(o.total || 0));
    byPerson[who].deliveryCharges = round2(byPerson[who].deliveryCharges + Number(o.deliveryCharge || 0));
  });
  var rows = Object.keys(byPerson).map(function (k) { return byPerson[k]; }).sort(function (a, b) { return b.deliveryCharges - a.deliveryCharges; });
  return { rows: rows, totalDeliveryCharges: round2(rows.reduce(function (s, r) { return s + r.deliveryCharges; }, 0)) };
};

// Wastage/damage grouped by product for a period.
exports.getWastage = function (db, opts) {
  var list = (db.wastage || []).filter(function (w) { return inRange(w, opts); });
  var byProduct = {};
  list.forEach(function (w) {
    var key = String(w.productId);
    if (!byProduct[key]) byProduct[key] = { productId: w.productId, sku: w.sku, name: w.name, qty: 0, value: 0, events: 0 };
    byProduct[key].qty = Math.round((byProduct[key].qty + Number(w.qty || 0)) * 1000) / 1000;
    byProduct[key].value = round2(byProduct[key].value + Number(w.value || 0));
    byProduct[key].events++;
  });
  return {
    entries: list,
    rows: Object.keys(byProduct).map(function (k) { return byProduct[k]; }).sort(function (a, b) { return b.value - a.value; }),
    totalQty: Math.round(list.reduce(function (s, w) { return s + Number(w.qty || 0); }, 0) * 1000) / 1000,
    totalValue: round2(list.reduce(function (s, w) { return s + Number(w.value || 0); }, 0))
  };
};

// Supplier payables aged by oldest unpaid purchase (mirrors Khata aging).
exports.getPayableAging = function (db) {
  var dates = require('./dates');
  var manageLib = require('./manage');
  var buckets = { '0-30': { count: 0, amount: 0 }, '31-60': { count: 0, amount: 0 }, '61-90': { count: 0, amount: 0 }, '90+': { count: 0, amount: 0 } };
  var rows = manageLib.listSuppliers(db).filter(function (s) { return s.payable > 0; }).map(function (s) {
    var oldest = null;
    (db.purchases || []).forEach(function (p) {
      var mine = String(p.supplierId) === String(s.id) || (!p.supplierId && p.supplier === s.name);
      if (mine && (!oldest || dates.comparableKey(p.date) < dates.comparableKey(oldest))) oldest = p.date;
    });
    var days = oldest ? dates.daysBetween(oldest) : null;
    var bucket = days == null ? '90+' : days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+';
    buckets[bucket].count++;
    buckets[bucket].amount = round2(buckets[bucket].amount + Number(s.payable || 0));
    return { supplierId: s.id, name: s.name, payable: s.payable, oldestPurchaseDate: oldest, daysOutstanding: days, bucket: bucket };
  }).sort(function (a, b) { return b.payable - a.payable; });
  return { buckets: buckets, totalPayable: round2(rows.reduce(function (s, r) { return s + r.payable; }, 0)), rows: rows };
};

// Printable delivery payout sheet: one row per dispatched/completed delivery.
exports.getDeliverySheet = function (db, opts) {
  var rows = (db.orders || []).filter(function (o) {
    return (o.status === 'dispatched' || o.status === 'completed') && o.dispatchedAt && inRange(o, opts);
  }).map(function (o) {
    return {
      orderId: o.id,
      token: o.token || null,
      date: o.date,
      customer: o.customer || 'Walk-in',
      phone: o.phone || '',
      assignedTo: o.dispatchedTo || 'Unassigned',
      dispatchedAt: o.dispatchedAt,
      deliveryCharge: Number(o.deliveryCharge || 0),
      total: Number(o.total || 0),
      status: o.status
    };
  }).sort(function (a, b) { return String(a.dispatchedAt) < String(b.dispatchedAt) ? 1 : -1; });
  var byPerson = {};
  rows.forEach(function (r) {
    if (!byPerson[r.assignedTo]) byPerson[r.assignedTo] = { assignedTo: r.assignedTo, deliveries: 0, charges: 0 };
    byPerson[r.assignedTo].deliveries++;
    byPerson[r.assignedTo].charges = round2(byPerson[r.assignedTo].charges + r.deliveryCharge);
  });
  return {
    rows: rows,
    byPerson: Object.keys(byPerson).map(function (k) { return byPerson[k]; }).sort(function (a, b) { return b.charges - a.charges; }),
    totalCharges: round2(rows.reduce(function (s, r) { return s + r.deliveryCharge; }, 0))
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
