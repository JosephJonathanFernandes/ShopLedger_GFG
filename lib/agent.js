// ShopLedger local agent: a skills registry + intent parser.
// No external LLM/API key is required — intents are matched deterministically
// against the shop's own data. Mutating skills require explicit confirmation.

var dates = require('./dates');
var inventory = require('./inventory');
var ledger = require('./ledger');
var reports = require('./reports');
var manage = require('./manage');
var ordersLib = require('./orders');

function round2(n) { return Math.round((Number(n) + 1e-9) * 100) / 100; }
function money(n) { return 'Rs.' + Number(n || 0).toFixed(2); }
function activeOrders(db) { return (db.orders || []).filter(function (o) { return o.status !== 'cancelled'; }); }

function findProduct(db, ref) {
  if (ref == null) return null;
  var s = String(ref).toLowerCase().trim();
  var byId = (db.products || []).filter(function (p) { return String(p.id) === s || String(p.sku).toLowerCase() === s; })[0];
  if (byId) return byId;
  return (db.products || []).filter(function (p) { return p.name.toLowerCase().indexOf(s) !== -1; })[0] || null;
}

function friendlyList(items, render) {
  if (!items || !items.length) return 'Nothing found.';
  return items.map(render).join('\n');
}

// ------------------------------------------------------------------ skills
var skills = {};

function skill(name, description, mutating, run) {
  skills[name] = { name: name, description: description, mutating: !!mutating, run: run };
}

skill('dashboard_summary', 'Overall shop overview: revenue, orders, Khata receivable, stock health.', false, function (db) {
  var s = reports.getDashboardSummary(db);
  return {
    data: s,
    text: 'Revenue ' + money(s.grossRevenue) + ' from ' + s.totalOrders + ' orders (' + s.pendingCount + ' pending, ' + s.cancelledCount + ' cancelled).\n' +
      'GST collected ' + money(s.totalTaxCollected) + ', discounts ' + money(s.totalDiscountGiven) + '.\n' +
      'Khata receivable ' + money(s.totalKhataReceivable) + '. Stock: ' + s.inventory.totalSkus + ' SKUs, ' +
      s.inventory.outOfStockCount + ' out of stock, ' + s.inventory.lowStockCount + ' low. GST mismatches: ' + s.reconciliationMismatchCount + '.'
  };
});

skill('sales_summary', 'Sales totals. args.period: "today" or "all".', false, function (db, args) {
  var period = (args && args.period === 'today') ? 'today' : 'all';
  var list = activeOrders(db);
  if (period === 'today') {
    var t = dates.today();
    list = list.filter(function (o) { return o.date === t; });
  }
  var revenue = round2(list.reduce(function (s, o) { return s + Number(o.total || 0); }, 0));
  var tax = round2(list.reduce(function (s, o) { return s + Number(o.tax || 0); }, 0));
  var units = 0; list.forEach(function (o) { (o.items || []).forEach(function (i) { units += Number(i.qty || 0); }); });
  return {
    data: { period: period, orders: list.length, revenue: revenue, tax: tax, units: units, avgOrderValue: list.length ? round2(revenue / list.length) : 0 },
    text: (period === 'today' ? 'Today' : 'All time') + ': ' + list.length + ' orders, revenue ' + money(revenue) +
      ', GST ' + money(tax) + ', ' + units + ' units sold, avg order ' + money(list.length ? revenue / list.length : 0) + '.'
  };
});

skill('low_stock', 'Products at or below reorder level / out of stock.', false, function (db) {
  var low = inventory.lowStock(db.products || []);
  return {
    data: low,
    text: low.length
      ? 'Low stock (' + low.length + '):\n' + friendlyList(low, function (p) { return '- ' + p.name + ' (' + p.sku + '): ' + p.sellable + ' sellable' + (p.outOfStock ? ' — OUT OF STOCK' : ''); })
      : 'All products are above reorder level.'
  };
});

skill('reorder_suggestions', 'Suggested purchase quantities from sales velocity and current stock.', false, function (db) {
  var suggestions = manage.suggestReorders(db).map(function (s) {
    return { id: s.id, sku: s.sku, name: s.name, sellable: s.sellable, reorderLevel: s.reorderLevel, unitsSold: s.unitsSold, suggestedQty: s.suggestedQty };
  });
  return {
    data: suggestions,
    text: suggestions.length
      ? 'Suggested purchases:\n' + friendlyList(suggestions, function (s) { return '- ' + s.name + ': order ~' + s.suggestedQty + ' (have ' + s.sellable + ', sold ' + s.unitsSold + ' so far)'; })
      : 'No reorders needed right now.'
  };
});

skill('khata_dues', 'Customers with outstanding Khata balance, highest first, with credit-limit utilisation.', false, function (db) {
  var customers = ledger.listCustomers(db)
    .filter(function (c) { return c.balance > 0; })
    .sort(function (a, b) { return b.balance - a.balance; })
    .map(function (c) {
      c.creditUsedPercent = c.creditLimit ? round2(c.balance / c.creditLimit * 100) : 0;
      c.nearLimit = c.creditUsedPercent >= 80;
      return c;
    });
  var total = round2(customers.reduce(function (s, c) { return s + c.balance; }, 0));
  return {
    data: { totalDue: total, customers: customers },
    text: customers.length
      ? 'Total Khata due: ' + money(total) + ' across ' + customers.length + ' accounts:\n' +
        friendlyList(customers, function (c) { return '- ' + c.name + ': ' + money(c.balance) + ' due (' + c.creditUsedPercent + '% of ' + money(c.creditLimit) + ' limit' + (c.nearLimit ? ', NEAR LIMIT' : '') + ')'; })
      : 'No Khata dues outstanding.'
  };
});

skill('customer_statement', 'Statement for one customer. args: {customerId} or {query:name}.', false, function (db, args) {
  args = args || {};
  var customer = null;
  if (args.customerId) customer = ledger.findCustomer(db, args.customerId);
  if (!customer && args.query) {
    var q = String(args.query).toLowerCase();
    customer = (db.customers || []).filter(function (c) { return c.name.toLowerCase().indexOf(q) !== -1; })[0];
  }
  if (!customer) return { data: null, text: 'Which customer? e.g. "statement of Meera" or pass customerId.' };
  var st = ledger.getStatement(db, customer.id);
  var ob = st.entries.slice().reverse().slice(0, 8);
  return {
    data: st,
    text: st.customer.name + ' balance due: ' + money(st.customer.balance) + ' (limit ' + money(st.customer.creditLimit) + ').\n' +
      (ob.length ? friendlyList(ob, function (e) { return '- ' + e.date + ' ' + e.kind + ' ' + e.ref + ': ' + money(e.amount); }) : 'No entries yet.')
  };
});

skill('gst_reconciliation', 'Invoice vs ledger GST mismatch report.', false, function (db) {
  var r = reports.getGstReconciliation(db);
  var bad = r.rows.filter(function (x) { return !x.matched; });
  return {
    data: r,
    text: r.mismatchCount === 0
      ? 'All ' + r.totalChecked + ' active invoices match the ledger.'
      : r.mismatchCount + ' of ' + r.totalChecked + ' orders mismatch (total delta ' + money(r.totalDelta) + '):\n' +
        friendlyList(bad.slice(0, 10), function (x) { return '- #' + x.orderId + ' ' + x.customer + ': ledger ' + money(x.ledgerTotal) + ' vs invoice ' + money(x.invoiceTotal); })
  };
});

skill('top_products', 'Best-selling products by gross revenue.', false, function (db) {
  var a = reports.getAnalytics(db);
  return {
    data: a.topProducts,
    text: a.topProducts.length
      ? 'Top products:\n' + friendlyList(a.topProducts, function (p, i) { return (i + 1) + '. ' + p.name + ' — ' + p.qty + ' sold, ' + money(p.revenue); })
      : 'No sales yet.'
  };
});

skill('product_search', 'Search catalogue by name/SKU/HSN. args.query.', false, function (db, args) {
  var q = String((args && args.query) || '').toLowerCase().trim();
  var hits = (db.products || []).filter(function (p) {
    return !q || p.name.toLowerCase().indexOf(q) !== -1 || String(p.sku).toLowerCase().indexOf(q) !== -1 || String(p.hsn || '').indexOf(q) !== -1;
  }).slice(0, 15);
  return {
    data: hits,
    text: hits.length
      ? friendlyList(hits, function (p) { return '- ' + p.name + ' (' + p.sku + ', HSN ' + (p.hsn || '-') + '): ' + money(p.price) + ', ' + inventory.getSellableStock(p) + ' available'; })
      : 'No products match "' + q + '".'
  };
});

skill('order_lookup', 'Lookup an order by id (args.id) or text query (args.query).', false, function (db, args) {
  args = args || {};
  var o = null;
  if (args.id) o = ordersLib.get(db, args.id);
  if (!o && args.query) {
    var q = String(args.query).toLowerCase();
    o = activeOrders(db).filter(function (x) { return String(x.customer || '').toLowerCase().indexOf(q) !== -1 || String(x.id) === q; })[0];
  }
  if (!o) return { data: null, text: 'Order not found.' };
  var items = (o.items || []).map(function (i) { return i.qty + 'x ' + i.name; }).join(', ');
  return {
    data: o,
    text: 'Order #' + o.id + ' (' + o.date + ', ' + (o.status || 'completed') + ', ' + (o.paymentMode || 'cash') + ') — ' + (o.customer || 'Walk-in') +
      '\nItems: ' + items + '\nSubtotal ' + money(o.subtotal) + ', discount ' + money(o.discount) + ', GST ' + money(o.tax) + ', Total ' + money(o.total) +
      (o.coupon ? '\nCoupon: ' + o.coupon : '')
  };
});

skill('daily_closing', 'Day-close report for today: sales, GST, expenses, Khata movement, stock value.', false, function (db) {
  var today = dates.today();
  var todays = activeOrders(db).filter(function (o) { return o.date === today; });
  var revenue = round2(todays.reduce(function (s, o) { return s + Number(o.total || 0); }, 0));
  var tax = round2(todays.reduce(function (s, o) { return s + Number(o.tax || 0); }, 0));
  var exp = (db.expenses || []).filter(function (e) { return e.date === today; });
  var expTotal = round2(exp.reduce(function (s, e) { return s + Number(e.amount || 0); }, 0));
  var settlements = (db.settlements || []).filter(function (s) { return s.date === today; });
  var settled = round2(settlements.reduce(function (s, x) { return s + Number(x.amount || 0); }, 0));
  var stockValue = round2((db.products || []).reduce(function (s, p) { return s + Number(p.stock || 0) * Number(p.price || 0); }, 0));
  var khata = round2(ledger.listCustomers(db).reduce(function (s, c) { return s + Number(c.balance || 0); }, 0));
  return {
    data: { date: today, orders: todays.length, revenue: revenue, tax: tax, expensesTotal: expTotal, expenses: exp, settlementsToday: settled, khataReceivable: khata, stockValue: stockValue, netCashToday: round2(revenue - expTotal + settled * 0) },
    text: 'Day close for ' + today + ':\n- Orders: ' + todays.length + ', revenue ' + money(revenue) + ' (GST ' + money(tax) + ')' +
      '\n- Expenses today: ' + money(expTotal) + (exp.length ? ' (' + exp.map(function (e) { return e.description + ' ' + money(e.amount); }).join(', ') + ')' : '') +
      '\n- Khata settlements received today: ' + money(settled) + '\n- Total Khata receivable: ' + money(khata) +
      '\n- Stock value at sell price: ' + money(stockValue)
  };
});

skill('khata_reminders_all', 'Draft reminder messages for all customers overdue 60+ days (drafts only, nothing is sent).', false, function (db) {
  var aging = reports.getKhataAging(db);
  var targets = aging.rows.filter(function (r) { return r.overdue || r.bucket === '61-90' || r.bucket === '90+'; });
  var drafts = targets.map(function (r) {
    var one = skills.khata_reminder.run(db, { customerId: r.customerId });
    return { customerId: r.customerId, name: r.name, balance: r.balance, daysOutstanding: r.daysOutstanding, message: one.data && one.data.message ? one.data.message : one.text, whatsappUrl: one.data && one.data.whatsappUrl ? one.data.whatsappUrl : null };
  });
  return {
    data: { count: drafts.length, drafts: drafts },
    text: drafts.length
      ? drafts.length + ' reminder draft(s) for 60+ day dues (not sent):\n' + friendlyList(drafts, function (d) { return '- ' + d.name + ' (' + money(d.balance) + ', ' + (d.daysOutstanding != null ? d.daysOutstanding + 'd' : 'opening') + '): "' + d.message + '"'; })
      : 'No customers are 60+ days overdue. Nothing to remind.'
  };
});

skill('supplier_dues', 'What we owe suppliers (purchases minus payments).', false, function (db) {
  var list = manage.listSuppliers(db).filter(function (s) { return s.payable > 0; }).sort(function (a, b) { return b.payable - a.payable; });
  var total = round2(list.reduce(function (s, x) { return s + x.payable; }, 0));
  return {
    data: { totalPayable: total, suppliers: list },
    text: list.length
      ? 'Total payable to suppliers: ' + money(total) + ':\n' + friendlyList(list, function (s) { return '- ' + s.name + ': ' + money(s.payable) + ' (bought ' + money(s.purchasesTotal) + ', paid ' + money(s.paymentsTotal) + ')'; })
      : 'No supplier dues outstanding.'
  };
});

skill('shift_status', 'Current open staff shift and expected cash in drawer.', false, function (db) {
  var shift = manage.currentShift(db);
  if (!shift) return { data: null, text: 'No shift is open. Open one from the Manage tab before billing.' };
  var since = shift.openedAt;
  var cashSales = (db.orders || []).filter(function (o) { return o.createdAt && o.createdAt >= since && o.status !== 'cancelled'; })
    .reduce(function (s, o) { return s + manage.cashPortion(o); }, 0);
  var cashExp = (db.expenses || []).filter(function (e) { return e.ts && e.ts >= since && (e.mode || 'cash') === 'cash'; })
    .reduce(function (s, e) { return s + Number(e.amount || 0); }, 0);
  var expected = round2(Number(shift.openingCash || 0) + cashSales - cashExp);
  return {
    data: { shift: shift, cashSales: round2(cashSales), cashExpenses: round2(cashExp), expectedCash: expected },
    text: 'Shift #' + shift.id + ' open (' + shift.cashier + ', since ' + shift.openedAt + '). Opening ' + money(shift.openingCash) +
      ', cash sales ' + money(cashSales) + ', cash expenses ' + money(cashExp) + ' → expected in drawer ' + money(expected) + '.'
  };
});

skill('pnl', 'Profit & loss summary (all time unless args.from/to given as DD/MM/YYYY).', false, function (db, args) {
  var p = reports.getPnL(db, args || {});
  return {
    data: p,
    text: 'P&L: net sales (excl. GST) ' + money(p.netSalesExclTax) + ', COGS ' + money(p.cogs) + ' (unknown-cost qty ' + p.unknownCostQty + ')' + '\n' +
      'Gross profit ' + money(p.grossProfit) + ' (' + p.grossMarginPercent + '%)' + '\n' +
      'Expenses ' + money(p.expensesTotal) + ', returns ' + money(p.returnsTotal) + ' → Net profit ' + money(p.netProfit) + '.'
  };
});

skill('record_wastage', 'Record damaged/expired stock wastage. args: {product (id/sku/name), qty, reason?}.', true, function (db, args) {
  args = args || {};
  var p = findProduct(db, args.product != null ? args.product : args.productId);
  if (!p) return { data: null, error: 'Product not found', text: 'Which product? I could not find "' + args.product + '".' };
  var r = manage.recordWastage(db, { productId: p.id, qty: args.qty, reason: args.reason || 'Damaged/Expired' });
  if (!r.ok) return { data: null, error: r.error, text: 'Could not record wastage: ' + r.error };
  return { data: r.wastage, text: 'Wastage recorded: ' + r.wastage.qty + 'x ' + p.name + ' (' + r.wastage.reason + '), stock now ' + p.stock + ', value lost ' + money(r.wastage.value) + '.' };
});

skill('salesman_performance', 'Orders and billings per salesman (all time).', false, function (db) {
  var list = require('./core').listSalesmen(db);
  return {
    data: list,
    text: list.length
      ? 'Salesmen:\n' + friendlyList(list, function (s) { return '- ' + s.name + (s.area ? ' (' + s.area + ')' : '') + ': ' + s.orderCount + ' orders, ' + money(s.totalBilled) + ' billed'; })
      : 'No salesmen registered yet (Manage tab).'
  };
});

skill('expiring_batches', 'Tracked stock batches expiring within 30 days (FEFO order).', false, function (db) {
  var items = require('./core').expiringBatches(db, 30);
  return {
    data: items,
    text: items.length
      ? 'Expiring batches (30 days):\n' + friendlyList(items, function (b) { return '- ' + b.name + ' [' + b.batchNo + ']: ' + b.qty + ' units, expires ' + b.expiryDate + ' (' + b.daysToExpiry + 'd)'; })
      : 'No tracked batches expire within 30 days.'
  };
});

skill('create_payment_plan', 'Create an installment plan for a customer. args: {customerId?, query?, total, installments, nextDue?, intervalDays?}.', true, function (db, args) {
  args = args || {};
  if (!args.customerId && args.query) {
    var c0 = customerNamedIn(db, String(args.query).toLowerCase());
    if (c0) args.customerId = c0.id;
  }
  var r = manage.createPaymentPlan(db, args);
  if (!r.ok) return { data: null, error: r.error, text: 'Could not create plan: ' + r.error };
  var p = r.plan;
  return { data: p, text: 'Plan #' + p.id + ' for ' + p.customerName + ': ' + p.installments.length + ' installments of ~' + money(p.installments[0].amount) + ', first due ' + p.installments[0].dueDate + '.' };
});

skill('pay_installment', 'Pay the next due installment of a plan. args: {planId, mode?}.', true, function (db, args) {
  var r = manage.payInstallment(db, (args || {}).planId, args || {});
  if (!r.ok) return { data: null, error: r.error, text: 'Could not pay installment: ' + r.error };
  return { data: r.plan, text: 'Installment #' + r.installment.n + ' paid (Rs.' + Number(r.installment.amount).toFixed(2) + '). Plan balance: ' + money(r.summary.balance) + '.' };
});

skill('set_rate_contract', 'Lock a supplier rate for a product. args: {supplierId?, supplier (name), product, rate, validUntil?}.', true, function (db, args) {
  args = args || {};
  var supplierId = args.supplierId;
  if (!supplierId && args.supplier) {
    var sup = (db.suppliers || []).filter(function (s) { return s.name.toLowerCase().indexOf(String(args.supplier).toLowerCase()) !== -1; })[0];
    if (sup) supplierId = sup.id;
  }
  var product = findProduct(db, args.product != null ? args.product : args.productId);
  if (!product) return { data: null, error: 'Product not found', text: 'Which product? I could not find "' + args.product + '".' };
  var r = manage.setRateContract(db, { supplierId: supplierId, productId: product.id, rate: args.rate, validUntil: args.validUntil || '' });
  if (!r.ok) return { data: null, error: r.error, text: 'Could not set rate contract: ' + r.error };
  return { data: r.contract, text: 'Rate locked: ' + r.contract.name + ' @ ' + money(r.contract.rate) + ' from ' + r.contract.supplierName + (r.contract.validUntil ? ' until ' + r.contract.validUntil : '') + '.' };
});

skill('payable_aging', 'Supplier payables aged by oldest unpaid purchase (0-30 / 31-60 / 61-90 / 90+ days).', false, function (db) {
  var r = reports.getPayableAging(db);
  var b = r.buckets;
  return {
    data: r,
    text: 'Payable aging (total ' + money(r.totalPayable) + '):\n' +
      '- 0-30 days: ' + money(b['0-30'].amount) + ' (' + b['0-30'].count + ' suppliers)\n' +
      '- 31-60 days: ' + money(b['31-60'].amount) + ' (' + b['31-60'].count + ')\n' +
      '- 61-90 days: ' + money(b['61-90'].amount) + ' (' + b['61-90'].count + ')\n' +
      '- 90+ days: ' + money(b['90+'].amount) + ' (' + b['90+'].count + ')'
  };
});

skill('supplier_statement', 'Statement for one supplier: purchases, returns, payments, balance. args: {supplierId} or {query:name}.', false, function (db, args) {
  args = args || {};
  var sup = null;
  if (args.supplierId) sup = manage.findSupplier(db, args.supplierId);
  if (!sup && args.query) {
    var q = String(args.query).toLowerCase();
    sup = (db.suppliers || []).filter(function (s) { return s.name.toLowerCase().indexOf(q) !== -1; })[0];
  }
  if (!sup) return { data: null, text: 'Which supplier? e.g. "supplier statement Acme".' };
  var stmt = manage.supplierStatement(db, sup.id);
  return {
    data: stmt,
    text: stmt.supplier.name + ': purchases ' + money(stmt.purchasesTotal) + ', returns ' + money(stmt.returnsTotal) +
      ', paid ' + money(stmt.paymentsTotal) + ' → balance payable ' + money(stmt.balance) + '.'
  };
});

skill('dispatch_order', 'Dispatch a pending order for delivery. args: {orderId, assignedTo?}.', true, function (db, args) {
  var r = ordersLib.dispatch(db, (args || {}).orderId, (args || {}).assignedTo || '');
  if (!r.ok) return { data: null, error: r.error, text: 'Could not dispatch: ' + r.error };
  return { data: r.order, text: 'Order #' + r.order.id + ' dispatched' + (r.order.dispatchedTo ? ' to ' + r.order.dispatchedTo : '') + '. Challan: /orders/' + r.order.id + '/challan' };
});

skill('share_catalog', 'Build a WhatsApp-ready price catalogue message from in-stock products.', false, function (db) {
  var items = (db.products || []).filter(function (p) { return inventory.getSellableStock(p) > 0; }).slice(0, 30);
  var shopName = require('../config').shop.name;
  var lines = [shopName + ' — Price List'];
  items.forEach(function (p) { lines.push('- ' + p.name + ': Rs.' + Number(p.price).toFixed(2) + ' / ' + (p.unit || 'unit')); });
  var text = lines.join('\n');
  var url = 'https://wa.me/?text=' + encodeURIComponent(text);
  return { data: { count: items.length, text: text, whatsappUrl: url }, text: 'Catalogue ready (' + items.length + ' items):\n' + text + '\nShare: ' + url };
});

skill('dispatch_report', 'Delivery payout summary by assignee (orders and delivery charges).', false, function (db, args) {
  var r = reports.getDispatchReport(db, args || {});
  return {
    data: r,
    text: r.rows.length
      ? 'Dispatch payouts (total charges ' + money(r.totalDeliveryCharges) + '):\n' + friendlyList(r.rows, function (x) { return '- ' + x.assignedTo + ': ' + x.orders + ' deliveries, charges ' + money(x.deliveryCharges) + ' (billed ' + money(x.grossTotal) + ')'; })
      : 'No dispatched deliveries yet.'
  };
});

skill('credit_suggestion', 'Suggest a credit-limit change from a customer payment history. args: {customerId} or {query:name}.', false, function (db, args) {
  var res = skills.customer_statement.run(db, args || {});
  if (!res.data) return { data: null, text: res.text };
  var c = res.data.customer;
  var billed = Number(c.openingBalance || 0) + Number(c.totalBilled || 0);
  var settledRatio = billed > 0 ? round2(Number(c.totalSettled || 0) / billed * 100) : 100;
  var suggested = c.balance > 0 && settledRatio < 50 ? Math.round(c.creditLimit * 0.5)
    : billed > 0 && settledRatio >= 80 && c.balance <= c.creditLimit * 0.3 ? Math.round(c.creditLimit * 1.25)
    : c.creditLimit;
  return {
    data: { customer: c, settledPercent: settledRatio, suggestedLimit: suggested },
    text: c.name + ': settled ' + settledRatio + '% of billed, current due ' + money(c.balance) + ' of ' + money(c.creditLimit) + ' limit. Suggested limit: ' + money(suggested) + (suggested !== c.creditLimit ? ' (adjust via PUT /api/customers/' + c.id + ')' : ' (keep) ') + '.'
  };
});

skill('commission_report', 'Sales commission by staff user at the shop commission percent.', false, function (db, args) {
  var c = reports.getCommission(db, args || {});
  return {
    data: c,
    text: c.ratePercent
      ? 'Commission at ' + c.ratePercent + '%: total ' + money(c.totalCommission) + '.\n' + friendlyList(c.rows, function (r) { return '- ' + r.user + ': ' + money(r.grossTotal) + ' billed (' + r.orders + ' orders) → ' + money(r.commission); })
      : 'Commission percent is not set (Shop Settings → commission %).'
  };
});

skill('create_purchase_order', 'Create a draft purchase order from reorder suggestions. args: {supplierId?}.', true, function (db, args) {
  var r = manage.createPoFromSuggestions(db, args || {});
  if (!r.ok) return { data: null, error: r.error, text: 'Could not create PO: ' + r.error };
  var po = r.purchaseOrder;
  return { data: po, text: 'Draft PO #' + po.id + ' created (' + po.lines.length + ' lines, est. ' + money(po.total) + ')' + (po.supplierName ? ' for ' + po.supplierName : '') + '. Receive it from Manage → Purchase Orders.' };
});

skill('receive_purchase_order', 'Receive a draft/ordered purchase order into stock. args: {purchaseOrderId}.', true, function (db, args) {
  var r = manage.receivePurchaseOrder(db, (args || {}).purchaseOrderId);
  if (!r.ok) return { data: null, error: r.error, text: 'Could not receive PO: ' + r.error };
  return { data: r.purchaseOrder, text: 'PO #' + r.purchaseOrder.id + ' received: ' + r.purchases.length + ' purchase(s) booked, stock updated.' };
});

skill('dead_stock', 'Stock that has not sold recently (default 90 days) or never sold. args.days optional.', false, function (db, args) {
  var r = reports.getDeadStock(db, args && args.days != null ? Number(args.days) : 90);
  return {
    data: r,
    text: r.count
      ? 'Dead stock (no sale in ' + r.withinDays + ' days): ' + r.count + ' items worth ' + money(r.stuckValue) + ':\n' +
        friendlyList(r.rows.slice(0, 10), function (x) { return '- ' + x.name + ': ' + x.sellable + ' units (' + money(x.stockValue) + ')' + (x.neverSold ? ', never sold' : ', last sold ' + x.lastSaleDate); })
      : 'No dead stock — everything has sold within ' + r.withinDays + ' days.'
  };
});

skill('khata_aging', 'Khata dues aged by oldest outstanding order (0-30 / 31-60 / 61-90 / 90+ days).', false, function (db) {
  var r = reports.getKhataAging(db);
  var b = r.buckets;
  return {
    data: r,
    text: 'Khata aging (total due ' + money(r.totalDue) + '):\n' +
      '- 0-30 days: ' + money(b['0-30'].amount) + ' (' + b['0-30'].count + ' accounts)\n' +
      '- 31-60 days: ' + money(b['31-60'].amount) + ' (' + b['31-60'].count + ')\n' +
      '- 61-90 days: ' + money(b['61-90'].amount) + ' (' + b['61-90'].count + ')\n' +
      '- 90+ days: ' + money(b['90+'].amount) + ' (' + b['90+'].count + ')' +
      (r.rows.length ? '\nOldest dues:\n' + friendlyList(r.rows.slice(0, 5), function (x) { return '- ' + x.name + ': ' + money(x.balance) + ' since ' + (x.oldestKhataOrderDate || 'opening balance'); }) : '')
  };
});

skill('inventory_valuation', 'Stock valuation at cost and sell price, by category.', false, function (db) {
  var v = reports.getInventoryValuation(db);
  return {
    data: v,
    text: 'Inventory value: ' + money(v.totalAtCost) + ' at cost (' + v.unknownCostSkus + ' SKUs without cost price, valued at sell price), ' +
      money(v.totalAtSellPrice) + ' at sell price → potential profit ' + money(v.potentialProfit) + '.'
  };
});

skill('record_purchase_return', 'Return stock to a supplier against a purchase. args: {purchaseId, qty, reason?}.', true, function (db, args) {
  var r = manage.recordPurchaseReturn(db, args || {});
  if (!r.ok) return { data: null, error: r.error, text: 'Could not record purchase return: ' + r.error };
  return { data: r.purchaseReturn, text: 'Purchase return recorded: ' + r.purchaseReturn.qty + 'x ' + r.purchaseReturn.name + ' to ' + (r.purchaseReturn.supplierName || 'supplier') + ' — payable reduced by ' + money(r.purchaseReturn.amount) + '.' };
});

skill('expiry_report', 'Products expired or expiring within 30 days.', false, function (db, args) {
  var within = args && args.days != null ? Number(args.days) : 30;
  var items = inventory.expiringSoon(db.products || [], within);
  return {
    data: items,
    text: items.length
      ? 'Expiry watch (next ' + within + ' days):\n' + friendlyList(items, function (p) {
          return '- ' + p.name + ' (' + p.sku + '): ' + (p.expired ? 'EXPIRED ' + Math.abs(p.daysToExpiry) + 'd ago' : 'expires in ' + p.daysToExpiry + 'd') + ' on ' + p.expiryDate + ', ' + p.sellable + ' sellable';
        })
      : 'Nothing expires within ' + within + ' days.'
  };
});

skill('customer_points', 'Loyalty points balance for a customer. args: {customerId} or {query:name}.', false, function (db, args) {
  var res = skills.customer_statement.run(db, args || {});
  if (!res.data) return { data: null, text: res.text };
  var c = res.data.customer;
  return {
    data: { customerId: c.id, name: c.name, pointsBalance: c.pointsBalance || 0 },
    text: c.name + ' has ' + (c.pointsBalance || 0) + ' loyalty points (= Rs.' + (c.pointsBalance || 0) + ' off, 1 pt per Rs.100 billed' +
      (c.tier ? ', ' + c.tier.name + ' tier earns ' + c.tier.multiplier + 'x points' : '') + ').'
  };
});

skill('khata_reminder', 'Draft a polite payment-reminder message for a customer. args: {customerId} or {query:name}. Does not send anything.', false, function (db, args) {
  args = args || {};
  var res = skills.customer_statement.run(db, args);
  if (!res.data) return { data: null, text: res.text };
  var c = res.data.customer;
  if (!(c.balance > 0)) return { data: res.data, text: c.name + ' has no outstanding balance. Nothing to remind.' };
  var message = 'Namaste ' + c.name + ' ji, your Khata balance is ' + money(c.balance) + '. Please visit the shop or UPI the payment at your convenience. Dhanyavaad! - Corner Shop';
  var waPhone = require('./share').normalizePhoneIN(c.phone);
  var whatsappUrl = waPhone ? 'https://wa.me/' + waPhone + '?text=' + encodeURIComponent(message) : null;
  return { data: { customer: c, message: message, whatsappUrl: whatsappUrl }, text: 'Draft reminder for ' + c.name + ' (not sent):\n"' + message + '"' + (whatsappUrl ? '\nWhatsApp: ' + whatsappUrl : '') };
});

skill('purchase_order', 'Generate a supplier purchase-order list from reorder suggestions. args: {supplier?}.', false, function (db, args) {
  args = args || {};
  var res = skills.reorder_suggestions.run(db, {});
  var items = res.data || [];
  if (!items.length) return { data: [], text: 'No purchase order needed — stock levels are fine.' };
  var lines = items.map(function (s) {
    var p = findProduct(db, s.id);
    var cost = p && p.costPrice ? Number(p.costPrice) : 0;
    return { name: s.name, sku: s.sku, qty: s.suggestedQty, unitCost: cost, amount: round2(s.suggestedQty * cost) };
  });
  var total = round2(lines.reduce(function (sum, l) { return sum + l.amount; }, 0));
  return {
    data: { supplier: args.supplier || '', lines: lines, estimatedTotal: total },
    text: 'Purchase order' + (args.supplier ? ' for ' + args.supplier : '') + ':\n' +
      lines.map(function (l) { return '- ' + l.name + ' (' + l.sku + '): ' + l.qty + (l.unitCost ? ' @ ' + money(l.unitCost) + ' = ' + money(l.amount) : ''); }).join('\n') +
      (total ? '\nEstimated total: ' + money(total) : '')
  };
});

// ---- mutating skills (confirmation required) ----
skill('record_expense', 'Record a shop expense. args: {amount, description, category?}.', true, function (db, args) {
  var r = manage.recordExpense(db, args || {});
  if (!r.ok) return { data: null, error: r.error, text: 'Could not record expense: ' + r.error };
  return { data: r.expense, text: 'Expense recorded: ' + r.expense.description + ' — ' + money(r.expense.amount) + ' (' + r.expense.category + ').' };
});

skill('adjust_stock', 'Adjust stock by delta (+/-). args: {product (id/sku/name), delta}.', true, function (db, args) {
  args = args || {};
  var p = findProduct(db, args.product != null ? args.product : args.productId);
  if (!p) return { data: null, error: 'Product not found', text: 'Which product? I could not find "' + args.product + '".' };
  var r = inventory.adjust(db.products, p.id, parseInt(args.delta, 10));
  if (!r.ok) return { data: null, error: r.error, text: 'Could not adjust stock: ' + r.error };
  return { data: r.product, text: 'Stock adjusted: ' + p.name + ' now ' + p.stock + ' units.' };
});

skill('record_purchase', 'Record a purchase (stock-in). args: {product, qty, unitCost?, supplier?}.', true, function (db, args) {
  args = args || {};
  var p = findProduct(db, args.product != null ? args.product : args.productId);
  if (!p) return { data: null, error: 'Product not found', text: 'Which product? I could not find "' + args.product + '".' };
  var r = manage.recordPurchase(db, { productId: p.id, qty: args.qty, unitCost: args.unitCost, supplier: args.supplier || '' });
  if (!r.ok) return { data: null, error: r.error, text: 'Could not record purchase: ' + r.error };
  return { data: r.purchase, text: 'Purchase recorded: ' + r.purchase.qty + 'x ' + p.name + ' for ' + money(r.purchase.total) + '. Stock now ' + p.stock + '.' };
});

// ------------------------------------------------------------------ parser
function customerNamedIn(db, text) {
  var lower = ' ' + text.toLowerCase() + ' ';
  var hits = (db.customers || []).filter(function (c) {
    if (lower.indexOf(c.name.toLowerCase()) !== -1) return true;
    // also match on any distinctive name token (e.g. "Meera" for "Meera Joshi")
    return c.name.toLowerCase().split(/\s+/).some(function (tok) {
      return tok.length > 3 && lower.indexOf(' ' + tok) !== -1;
    });
  });
  return hits.length ? hits[0] : null;
}

exports.parseIntent = function (db, message, context) {
  var raw = String(message || '').trim();
  var text = raw.toLowerCase();
  if (!text) return { skill: null, args: {}, text: 'Say something like "today sales", "who owes khata?", or "low stock".' };

  // Conversational context: "uska balance", "that order", "same customer"...
  if (context) {
    if (/\b(uska|uski|unka|same customer|that customer|his|her)\b/.test(text) && context.lastCustomerId) {
      if (/\border\b/.test(text) && context.lastOrderId) {
        return { skill: 'order_lookup', args: { id: context.lastOrderId } };
      }
      return { skill: 'customer_statement', args: { customerId: context.lastCustomerId } };
    }
    if (/\b(that order|same order|this order)\b/.test(text) && context.lastOrderId) {
      return { skill: 'order_lookup', args: { id: context.lastOrderId } };
    }
  }

  var cust = customerNamedIn(db, text);
  var orderId = text.match(/order\s*#?\s*(\d+)/);
  var expenseAmt = text.match(/expense[^0-9]*(\d+(?:\.\d+)?)/) || text.match(/(\d+(?:\.\d+)?)\s*(?:rs\.?|rupees?|₹)?\s*(?:expense|rent|kharcha)/);
  var stockAdd = text.match(/(?:add|increase|stock in)\s*(\d+)\s+(?:of\s+)?(.+?)(?:\s+stock)?$/);

  var rules = [
    { re: /remind all|all.*reminder|saare.*reminder|overdue.*remind/, skill: 'khata_reminders_all', args: {} },
    { re: /remind|reminder/, skill: 'khata_reminder', args: cust ? { customerId: cust.id, query: cust.name } : {} },
    { re: /dispatch|out for delivery|bhej do|delivery.*bhej/, skill: 'dispatch_order', args: (raw.match(/order\s*#?\s*(\d+)/i) ? { orderId: Number(raw.match(/order\s*#?\s*(\d+)/i)[1]) } : {}) },
    { re: /catalog|price list.*(share|bhejo|send)|share.*price/, skill: 'share_catalog', args: {} },
    { re: /dispatch report|delivery.*payout|kisne deliver|delivery wala/, skill: 'dispatch_report', args: {} },
    { re: /credit limit.*(suggest|increase|badhao)|limit badhana|credit suggestion/, skill: 'credit_suggestion', args: cust ? { customerId: cust.id, query: cust.name } : {} },
    { re: /wastage|damage|kharab|spoil/, skill: 'record_wastage', args: (function () { var m = raw.match(/(\d+(?:\.\d+)?)\s*(?:x\s*)?(.*)/i); return m ? { qty: Number(m[1]), product: (m[2] || '').replace(/wastage|damage|kharab|spoil/gi, '').trim() } : {}; })() },
    { re: /salesman.*performance|salesman.*report|salesman.*kitna/, skill: 'salesman_performance', args: {} },
    { re: /expiring batch|batch.*expir/, skill: 'expiring_batches', args: {} },
    { re: /commission|salesman|sells.*kitna|kisne becha/, skill: 'commission_report', args: {} },
    { re: /installment|emi|kisht/, skill: 'create_payment_plan', args: (function () { var a = {}; var m = raw.match(/(\d+(?:\.\d+)?)/); if (m) a.total = Number(m[1]); var n = raw.match(/(\d+)\s*(?:installments|kisht|months?)/i); if (n) a.installments = Number(n[1]); if (cust) a.customerId = cust.id; return a; })() },
    { re: /pay.*installment|installment.*pay|kisht.*bhar/, skill: 'pay_installment', args: (raw.match(/plan\s*#?\s*(\d+)/i) ? { planId: Number(raw.match(/plan\s*#?\s*(\d+)/i)[1]) } : {}) },
    { re: /rate contract|lock.*rate|rate.*lock|contract rate/, skill: 'set_rate_contract', args: {} },
    { re: /create (?:a )?(?:purchase order|po)\b|po banao/, skill: 'create_purchase_order', args: {} },
    { re: /receive po|po receive|maal aaya/, skill: 'receive_purchase_order', args: (raw.match(/po\s*#?\s*(\d+)/i) ? { purchaseOrderId: Number(raw.match(/po\s*#?\s*(\d+)/i)[1]) } : {}) },
    { re: /dead stock|not selling|slow moving|unsold/, skill: 'dead_stock', args: {} },
    { re: /payable aging|payable ageing|supplier.*aging|supplier.*ageing/, skill: 'payable_aging', args: {} },
    { re: /aging|ageing/, skill: 'khata_aging', args: {} },
    { re: /valuation|stock value|inventory value/, skill: 'inventory_valuation', args: {} },
    { re: /purchase return|return.*supplier|supplier.*return/, skill: 'record_purchase_return', args: (raw.match(/purchase\s*#?\s*(\d+)/i) ? { purchaseId: Number(raw.match(/purchase\s*#?\s*(\d+)/i)[1]), qty: Number((raw.match(/(\d+)\s*(?:units?|pcs?|x\b)/i) || [])[1] || 1) } : {}) },
    { re: /payable aging|payable ageing|supplier.*aging|supplier.*ageing/, skill: 'payable_aging', args: {} },
    { re: /supplier statement|supplier.*hisab/, skill: 'supplier_statement', args: {} },
    { re: /supplier|payable|hamein.*dena|dena hai/, skill: 'supplier_dues', args: {} },
    { re: /shift|cash drawer|drawer/, skill: 'shift_status', args: {} },
    { re: /p&l|profit and loss|profit.*loss|net profit|munafa/, skill: 'pnl', args: {} },
    { re: /expir/, skill: 'expiry_report', args: {} },
    { re: /points|loyalty/, skill: 'customer_points', args: cust ? { customerId: cust.id, query: cust.name } : {} },
    { re: /reorder suggestion|what to order|purchase suggestion|kya mangwana|mangwana hai/, skill: 'reorder_suggestions', args: {} },
    { re: /daily closing|day close|closing report|day.?end|aaj ka hisaab|today.*closing/, skill: 'daily_closing', args: {} },
    { re: /low stock|stock kam|out of stock|reorder|stock.*low/, skill: 'low_stock', args: {} },
    { re: /top (product|item|seller|selling)|best seller|best selling|fast.?moving/, skill: 'top_products', args: {} },
    { re: /gst|reconcil|mismatch|invoice.*ledger|ledger.*invoice/, skill: 'gst_reconciliation', args: {} },
    { re: /statement|passbook|hisab kitab/, skill: 'customer_statement', args: cust ? { customerId: cust.id, query: cust.name } : {} },
    { re: /khata|udhaar|credit due|outstanding|who owes|receivable|len den|paisa.*baki|baki hai/, skill: 'khata_dues', args: {} },
    { re: /purchase order|po list|supplier order|mangwane wala/, skill: 'purchase_order', args: {} },
    { re: /remind|reminder|message.*(baki|khata|balance)|baki.*message/, skill: 'khata_reminder', args: cust ? { customerId: cust.id, query: cust.name } : {} },
    { re: /expense|kharcha/, skill: 'record_expense', args: expenseAmt ? { amount: Number(expenseAmt[1]), description: raw.replace(/.*expense/i, '').replace(/^\s*(rs\.?|₹)?\s*[0-9.]+\s*/i, '').trim() || 'Expense', category: 'General' } : {} },
    { re: /add .*stock|increase .*stock|stock in/, skill: 'adjust_stock', args: stockAdd && stockAdd[2] ? { delta: Number(stockAdd[1]), product: stockAdd[2].trim() } : {} },
    { re: /\b(orders?|bill)\b/, skill: 'order_lookup', args: orderId ? { id: Number(orderId[1]) } : { query: raw.replace(/^.*?(?:for|of)\s+/i, '').trim() } },
    { re: /today|aaj/, skill: 'sales_summary', args: { period: 'today' } },
    { re: /sale|revenue|income|bikri|earning/, skill: 'sales_summary', args: { period: 'all' } },
    { re: /search|find|price of|product|item|stock of/, skill: 'product_search', args: { query: raw.replace(/^(search|find|price of|product|item|stock of)\s+/i, '').replace(/^(for\s+)/i, '').trim() } },
    { re: /dashboard|overview|summary|shop.*status|status/, skill: 'dashboard_summary', args: {} }
  ];

  for (var i = 0; i < rules.length; i++) {
    if (rules[i].re.test(text)) return { skill: rules[i].skill, args: rules[i].args };
  }
  if (cust) return { skill: 'customer_statement', args: { customerId: cust.id, query: cust.name } };
  return { skill: null, args: {}, text: 'I can help with sales, Khata dues, low stock, GST reconciliation, statements, day closing and more. Try: "today sales", "who owes khata?", "low stock", "GST mismatch", "statement of Meera", "top products".' };
};

// ------------------------------------------------------------------ runner
exports.listSkills = function () {
  return Object.keys(skills).map(function (k) {
    return { name: skills[k].name, description: skills[k].description, mutating: skills[k].mutating };
  });
};

exports.runSkill = function (db, name, args, opts) {
  opts = opts || {};
  var s = skills[name];
  if (!s) return { ok: false, error: 'Unknown skill: ' + name, available: exports.listSkills().map(function (x) { return x.name; }) };
  args = args || {};
  if (s.mutating && !opts.confirm) {
    return {
      ok: true, needsConfirmation: true, skill: name, args: args,
      text: 'Confirm to run "' + name + '" with ' + JSON.stringify(args) + '? Re-send with confirm=true.'
    };
  }
  var result = s.run(db, args);
  if (result.error) return { ok: false, error: result.error, skill: name, text: result.text };
  return { ok: true, skill: name, args: args, mutating: s.mutating, data: result.data, text: result.text };
};

function nextContext(prev, intent, result) {
  var ctx = Object.assign({}, prev || {});
  if (result && result.data) {
    if (result.data.customer && result.data.customer.id != null) ctx.lastCustomerId = result.data.customer.id;
    if (result.data.customerId != null) ctx.lastCustomerId = result.data.customerId;
    if (result.data.id != null && intent && intent.skill === 'order_lookup') ctx.lastOrderId = result.data.id;
    if (intent && intent.skill === 'order_lookup' && intent.args && intent.args.id) ctx.lastOrderId = intent.args.id;
    if (Array.isArray(result.data) && result.data.length && result.data[0] && result.data[0].id != null) {
      ctx.lastProductId = result.data[0].id;
    }
    if (result.data.productId != null) ctx.lastProductId = result.data.productId;
  }
  if (intent && intent.args && intent.args.customerId) ctx.lastCustomerId = intent.args.customerId;
  return ctx;
}

exports.chat = function (db, message, opts) {
  opts = opts || {};
  // Compound commands: "low stock; who owes khata?" or "x and then y" run in sequence.
  var parts = String(message || '').split(/\s+and\s+then\s+|\s*;\s*/i).map(function (s) { return s.trim(); }).filter(Boolean);
  if (parts.length > 1) {
    var ctx = opts.context || {};
    var texts = [];
    var skillsUsed = [];
    var pending = null;
    for (var i = 0; i < parts.length; i++) {
      var step = exports.chat(db, parts[i], { confirm: opts.confirm, context: ctx });
      ctx = step.context || ctx;
      texts.push(step.text || step.error || '');
      skillsUsed.push(step.skill);
      if (step.needsConfirmation && !pending) pending = step;
    }
    var out = {
      ok: true, compound: true, parts: parts, skills: skillsUsed,
      skill: skillsUsed.join('+'), text: texts.join('\n---\n'),
      context: ctx, message: message
    };
    if (pending) {
      out.needsConfirmation = true;
      out.pending = { skill: pending.skill, args: pending.args };
    }
    return out;
  }

  var intent = exports.parseIntent(db, message, opts.context);
  if (!intent.skill) {
    return { ok: true, skill: null, text: intent.text, intent: intent, context: opts.context || {}, message: message };
  }
  var result = exports.runSkill(db, intent.skill, intent.args, opts);
  result.intent = intent;
  result.message = message;
  result.context = nextContext(opts.context, intent, result);
  return result;
};

exports.skills = skills;
