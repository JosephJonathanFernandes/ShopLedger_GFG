var express = require('express');
var config = require('../config');
var store = require('../lib/store');
var manage = require('../lib/manage');
var ledger = require('../lib/ledger');
var inventory = require('../lib/inventory');
var reports = require('../lib/reports');

var router = express.Router();

function audit(db, action, details) { store.appendAudit(db, action, details); store.write(db); }

// --- Products ---
router.post('/products', function (req, res) {
  var db = store.read();
  var r = manage.createProduct(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'PRODUCT_CREATED', r.product.sku + ' ' + r.product.name);
  res.status(201).json(r.product);
});

router.put('/products/:id', function (req, res) {
  var db = store.read();
  var r = manage.updateProduct(db, req.params.id, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'PRODUCT_UPDATED', r.product.sku + ' ' + r.product.name);
  res.json(r.product);
});

router.post('/products/:id/reserve', function (req, res) {
  var db = store.read();
  var body = req.body || {};
  var qty = Number(body.qty || 0);
  var delta = body.action === 'release' ? -Math.abs(qty) : Math.abs(qty);
  var r = manage.adjustReserve(db, req.params.id, delta);
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'STOCK_RESERVE_CHANGED', r.product.sku + ' reserved=' + r.product.reserved + ' sellable=' + r.sellable);
  res.json(Object.assign({}, r.product, { sellable: r.sellable }));
});

router.post('/products/:id/stock-adjust', function (req, res) {
  var db = store.read();
  var delta = parseInt((req.body || {}).delta, 10);
  if (isNaN(delta)) return res.status(400).json({ error: 'delta (integer) is required' });
  var r = inventory.adjust(db.products, req.params.id, delta);
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'STOCK_ADJUSTED', r.product.sku + ' delta ' + delta + ' -> stock ' + r.product.stock);
  res.json(r.product);
});

router.get('/products/:id/price-history', function (req, res) {
  var db = store.read();
  res.json((db.priceHistory || []).filter(function (h) { return String(h.productId) === String(req.params.id); }));
});

// Bulk stock adjustment: {items:[{id, delta}, ...]} — all-or-nothing.
router.post('/products/bulk-adjust', function (req, res) {
  var db = store.read();
  var items = ((req.body || {}).items || []);
  if (!items.length) return res.status(400).json({ error: 'items array is required' });
  // validate first
  for (var i = 0; i < items.length; i++) {
    var p = inventory.find(db.products, items[i].id);
    if (!p) return res.status(400).json({ error: 'Unknown product ID ' + items[i].id });
    if (Number(p.stock || 0) + Number(items[i].delta || 0) < 0) {
      return res.status(400).json({ error: 'Stock would go negative for ' + p.name });
    }
  }
  var updated = items.map(function (it) {
    return inventory.adjust(db.products, it.id, parseInt(it.delta, 10) || 0).product;
  });
  audit(db, 'STOCK_BULK_ADJUSTED', items.length + ' product(s) adjusted');
  res.json(updated);
});

// --- Purchases (inward stock) ---
router.get('/purchases', function (req, res) {
  var db = store.read();
  res.json(db.purchases || []);
});
router.post('/purchases', function (req, res) {
  var db = store.read();
  var r = manage.recordPurchase(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'PURCHASE_RECORDED', r.purchase.name + ' x' + r.purchase.qty);
  res.status(201).json(r);
});

// --- Purchase orders ---
router.get('/purchase-orders', function (req, res) {
  var db = store.read();
  res.json(db.purchaseOrders || []);
});
router.post('/purchase-orders/from-suggestions', function (req, res) {
  var db = store.read();
  var r = manage.createPoFromSuggestions(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'PO_CREATED', 'PO #' + r.purchaseOrder.id + ' from suggestions (' + r.purchaseOrder.lines.length + ' lines)');
  res.status(201).json(r.purchaseOrder);
});
router.post('/purchase-orders', function (req, res) {
  var db = store.read();
  var r = manage.createPurchaseOrder(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'PO_CREATED', 'PO #' + r.purchaseOrder.id + ' (' + r.purchaseOrder.lines.length + ' lines)');
  res.status(201).json(r.purchaseOrder);
});
router.post('/purchase-orders/:id/status', function (req, res) {
  var db = store.read();
  var r = manage.setPurchaseOrderStatus(db, req.params.id, String((req.body || {}).status || '').toLowerCase());
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'PO_STATUS', 'PO #' + r.purchaseOrder.id + ' -> ' + r.purchaseOrder.status);
  res.json(r.purchaseOrder);
});
router.post('/purchase-orders/:id/email', async function (req, res) {
  var db = store.read();
  var po = manage.findPurchaseOrder(db, req.params.id);
  if (!po) return res.status(404).json({ error: 'Purchase order not found' });
  var sup = po.supplierId ? manage.findSupplier(db, po.supplierId) : null;
  var to = (req.body || {}).to || (sup && sup.email) || '';
  if (!to) return res.status(400).json({ error: 'No email address: pass {to} or add an email to the supplier' });
  var result = await require('../lib/mailer').sendPurchaseOrderEmail(po, to, null);
  if (!result.ok) return res.status(result.error && result.error.indexOf('not configured') !== -1 ? 503 : 400).json({ error: result.error });
  store.appendAudit(db, 'PO_EMAILED', 'PO #' + po.id + ' emailed to ' + to);
  store.write(db);
  res.json(result);
});
router.post('/purchase-orders/:id/receive', function (req, res) {
  var db = store.read();
  var r = manage.receivePurchaseOrder(db, req.params.id);
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'PO_RECEIVED', 'PO #' + r.purchaseOrder.id + ' received (' + r.purchases.length + ' purchases)');
  res.json(r.purchaseOrder);
});

// Soft-delete a product (deactivate): history in orders/purchases is preserved.
router.delete('/products/:id', function (req, res) {
  var db = store.read();
  var r = manage.updateProduct(db, req.params.id, { active: false });
  if (!r.ok) return res.status(404).json({ error: r.error });
  audit(db, 'PRODUCT_DEACTIVATED', r.product.sku + ' ' + r.product.name);
  res.json(r.product);
});

// --- Wastage register ---
router.get('/wastage', function (req, res) {
  var db = store.read();
  res.json(db.wastage || []);
});
router.post('/wastage', function (req, res) {
  var db = store.read();
  var r = manage.recordWastage(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'WASTAGE_RECORDED', r.wastage.name + ' x' + r.wastage.qty + ' (' + r.wastage.reason + ')');
  res.status(201).json(r);
});

// --- Rate contracts ---
router.get('/rate-contracts', function (req, res) {
  var db = store.read();
  res.json(manage.listRateContracts(db));
});
router.post('/rate-contracts', function (req, res) {
  var db = store.read();
  var r = manage.setRateContract(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'RATE_CONTRACT_SET', r.contract.supplierName + ' · ' + r.contract.name + ' @ Rs.' + r.contract.rate);
  res.status(201).json(r.contract);
});

// --- Payment plans (installments) ---
router.get('/payment-plans', function (req, res) {
  var db = store.read();
  res.json(manage.listPaymentPlans(db));
});
router.post('/payment-plans', function (req, res) {
  var db = store.read();
  var r = manage.createPaymentPlan(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'PLAN_CREATED', 'Plan #' + r.plan.id + ' for ' + r.plan.customerName + ' Rs.' + r.plan.total + ' x' + r.plan.installments.length);
  res.status(201).json(r.plan);
});
router.post('/payment-plans/:id/pay', function (req, res) {
  var db = store.read();
  var r = manage.payInstallment(db, req.params.id, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'PLAN_INSTALLMENT_PAID', 'Plan #' + r.plan.id + ' installment #' + r.installment.n + ' paid');
  res.json(r);
});

// --- Purchase returns (back to supplier) ---
router.get('/purchase-returns', function (req, res) {
  var db = store.read();
  res.json(db.purchaseReturns || []);
});
router.post('/purchase-returns', function (req, res) {
  var db = store.read();
  var r = manage.recordPurchaseReturn(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'PURCHASE_RETURN', r.purchaseReturn.name + ' x' + r.purchaseReturn.qty + ' to ' + r.purchaseReturn.supplierName);
  res.status(201).json(r);
});

// --- Stock takes ---
router.get('/stock-takes', function (req, res) {
  var db = store.read();
  res.json(db.stockTakes || []);
});
router.post('/stock-takes', function (req, res) {
  var db = store.read();
  var r = manage.stockTake(db, (req.body || {}).items || []);
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'STOCK_TAKE', r.stockTake.mismatched + ' mismatched line(s), variance ' + r.stockTake.totalVarianceUnits + ' units');
  res.status(201).json(r.stockTake);
});

// --- Returns ---
router.get('/returns', function (req, res) {
  var db = store.read();
  res.json(db.returns || []);
});
router.post('/orders/:id/return', function (req, res) {
  var db = store.read();
  var r = manage.recordReturn(db, req.params.id, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'RETURN_RECORDED', 'Order #' + req.params.id + ' return recorded');
  res.status(201).json(r);
});

// --- Suppliers & payables ---
router.get('/suppliers', function (req, res) {
  var db = store.read();
  res.json(manage.listSuppliers(db));
});
router.post('/suppliers', function (req, res) {
  var db = store.read();
  var r = manage.createSupplier(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'SUPPLIER_CREATED', r.supplier.name);
  res.status(201).json(r.supplier);
});
router.get('/suppliers/:id/statement', function (req, res) {
  var db = store.read();
  var stmt = manage.supplierStatement(db, req.params.id);
  if (!stmt) return res.status(404).json({ error: 'Supplier not found' });
  if (req.query.format === 'html') {
    function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
    function money(n) { return 'Rs.' + Number(n || 0).toFixed(2); }
    var s = stmt.supplier;
    var pRows = stmt.purchases.map(function (p) {
      return '<tr><td>' + esc(p.date) + '</td><td>' + esc(p.name) + ' x' + esc(p.qty) + '</td><td class="r">' + money(p.total) + '</td></tr>';
    }).join('');
    var payRows = stmt.payments.map(function (p) {
      return '<tr><td>' + esc(p.date) + '</td><td>Payment (' + esc(p.mode) + ')</td><td class="r">' + money(p.amount) + '</td></tr>';
    }).join('');
    var retRows = stmt.purchaseReturns.map(function (r) {
      return '<tr><td>' + esc(r.date) + '</td><td>Return: ' + esc(r.name) + ' x' + esc(r.qty) + '</td><td class="r">-' + money(r.amount) + '</td></tr>';
    }).join('');
    return res.send('<!doctype html><html><head><meta charset="utf-8"><title>Supplier Statement - ' + esc(s.name) + '</title>' +
      '<style>body{font-family:Arial,sans-serif;margin:32px;color:#0f172a}table{width:100%;border-collapse:collapse;font-size:13px;margin:16px 0}th,td{padding:8px;border-bottom:1px solid #e2e8f0;text-align:left}.r{text-align:right}.bal{font-size:18px;font-weight:700}@media print{button{display:none}}</style></head><body>' +
      '<h1>Supplier Statement</h1><p><strong>' + esc(s.name) + '</strong>' + (s.phone ? ' · ' + esc(s.phone) : '') + (s.gstin ? ' · GSTIN ' + esc(s.gstin) : '') + '</p>' +
      '<p class="bal">Balance payable: ' + money(stmt.balance) + '</p>' +
      '<h3>Purchases</h3><table><tr><th>Date</th><th>Item</th><th class="r">Amount</th></tr>' + pRows + '</table>' +
      '<h3>Returns to Supplier</h3><table><tr><th>Date</th><th>Item</th><th class="r">Amount</th></tr>' + (retRows || '<tr><td colspan="3">None</td></tr>') + '</table>' +
      '<h3>Payments Made</h3><table><tr><th>Date</th><th>Item</th><th class="r">Amount</th></tr>' + (payRows || '<tr><td colspan="3">None</td></tr>') + '</table>' +
      '<button onclick="window.print()">Print</button></body></html>');
  }
  res.json(stmt);
});
router.post('/suppliers/:id/payments', function (req, res) {
  var db = store.read();
  var r = manage.recordSupplierPayment(db, req.params.id, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  if (!r.idempotent) audit(db, 'SUPPLIER_PAID', r.payment.supplierName + ' Rs.' + r.payment.amount);
  res.status(r.idempotent ? 200 : 201).json(r.payment);
});

// --- Held bills ---
router.get('/held-bills', function (req, res) {
  var db = store.read();
  res.json(db.heldBills || []);
});
router.post('/held-bills', function (req, res) {
  var db = store.read();
  var r = manage.createHeldBill(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'BILL_HELD', 'Held bill #' + r.heldBill.id + ' (' + r.heldBill.items.length + ' items)');
  res.status(201).json(r.heldBill);
});
router.delete('/held-bills/:id', function (req, res) {
  var db = store.read();
  var r = manage.deleteHeldBill(db, req.params.id);
  if (!r.ok) return res.status(404).json({ error: r.error });
  store.write(db);
  res.json({ ok: true });
});

// --- Staff shifts ---
router.get('/shifts', function (req, res) {
  var db = store.read();
  res.json({ current: manage.currentShift(db), shifts: (db.shifts || []).slice().reverse() });
});
router.post('/shifts/open', function (req, res) {
  var db = store.read();
  var r = manage.openShift(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'SHIFT_OPENED', 'Shift #' + r.shift.id + ' by ' + r.shift.cashier);
  res.status(201).json(r.shift);
});
router.post('/shifts/close', function (req, res) {
  var db = store.read();
  var r = manage.closeShift(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'SHIFT_CLOSED', 'Shift #' + r.shift.id + ' variance Rs.' + r.shift.variance);
  res.json(r.shift);
});

// --- Expenses ---
router.get('/expenses', function (req, res) {
  var db = store.read();
  res.json(db.expenses || []);
});
router.post('/expenses', function (req, res) {
  var db = store.read();
  var r = manage.recordExpense(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'EXPENSE_RECORDED', r.expense.description + ' ' + r.expense.amount);
  res.status(201).json(r);
});

// --- Customers ---
router.post('/customers', function (req, res) {
  var db = store.read();
  var r = ledger.createCustomer(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'CUSTOMER_CREATED', r.customer.name);
  res.status(201).json(r.customer);
});
router.put('/customers/:id', function (req, res) {
  var db = store.read();
  var r = ledger.updateCustomer(db, req.params.id, req.body || {});
  if (!r.ok) return res.status(404).json({ error: r.error });
  audit(db, 'CUSTOMER_UPDATED', r.customer.name);
  res.json(r.customer);
});
// (Customer statement JSON/HTML lives in routes/customers.js.)

// --- Order status transitions ---
router.post('/orders/:id/status', function (req, res) {
  var db = store.read();
  var orders = require('../lib/orders');
  var next = String((req.body || {}).status || '').toLowerCase();
  var r = orders.setStatus(db, req.params.id, next, (req.body || {}).reason || '');
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'ORDER_STATUS', 'Order #' + r.order.id + ' -> ' + next);
  res.json(r.order);
});

// --- Analytics & settings & audit ---
router.get('/reports/analytics', function (req, res) {
  var db = store.read();
  res.json(reports.getAnalytics(db, { from: req.query.from || '', to: req.query.to || '' }));
});

// --- Coupons (DB-backed; config coupons remain as fallback defaults) ---
router.post('/coupons', function (req, res) {
  var db = store.read();
  var r = manage.createCoupon(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'COUPON_CREATED', r.coupon.code);
  res.status(201).json(r.coupon);
});
router.put('/coupons/:code', function (req, res) {
  var db = store.read();
  var r = manage.updateCoupon(db, req.params.code, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'COUPON_UPDATED', r.coupon.code);
  res.json(r.coupon);
});
router.delete('/coupons/:code', function (req, res) {
  var db = store.read();
  var r = manage.deleteCoupon(db, req.params.code);
  if (!r.ok) return res.status(404).json({ error: r.error });
  audit(db, 'COUPON_DELETED', req.params.code);
  res.json({ ok: true });
});

// --- CSV import ---
router.post('/import/products', function (req, res) {
  var db = store.read();
  var body = req.body || {};
  var records;
  if (body.csv) {
    records = require('../lib/csv').parseCsv(body.csv).records;
  } else if (body.rows) {
    records = body.rows;
  } else {
    return res.status(400).json({ error: 'Send {csv: "..."} or {rows: [...]}' });
  }
  var result = manage.importProducts(db, records);
  audit(db, 'PRODUCTS_IMPORTED', result.created.length + ' created, ' + result.errors.length + ' errors');
  res.status(201).json({ created: result.created.length, products: result.created, errors: result.errors });
});

router.post('/import/customers', function (req, res) {
  var db = store.read();
  var body = req.body || {};
  var records;
  if (body.csv) {
    records = require('../lib/csv').parseCsv(body.csv).records;
  } else if (body.rows) {
    records = body.rows;
  } else {
    return res.status(400).json({ error: 'Send {csv: "..."} or {rows: [...]}' });
  }
  var result = manage.importCustomers(db, records);
  audit(db, 'CUSTOMERS_IMPORTED', result.created.length + ' created, ' + result.errors.length + ' errors');
  res.status(201).json({ created: result.created.length, customers: result.created, errors: result.errors });
});
router.get('/settings', function (req, res) {
  var db = store.read();
  res.json({ shop: Object.assign({}, config.shop, db.settings || {}) });
});
router.put('/settings', function (req, res) {
  var db = store.read();
  var allowed = ['name', 'tagline', 'address', 'phone', 'gstin', 'stateCode', 'upiId', 'invoicePrefix', 'commissionPercent', 'receiptWidth', 'minOrderValue', 'freeDeliveryAbove'];
  allowed.forEach(function (k) { if (req.body && req.body[k] != null) { db.settings[k] = String(req.body[k]); config.shop[k] = String(req.body[k]); } });
  audit(db, 'SETTINGS_UPDATED', 'Shop settings updated');
  res.json({ shop: Object.assign({}, config.shop, db.settings) });
});
router.get('/audit', function (req, res) {
  var db = store.read();
  res.json((db.auditLog || []).slice(0, 100));
});
router.get('/audit.csv', function (req, res) {
  var db = store.read();
  var rows = (db.auditLog || []).map(function (a) { return [a.ts, a.action, a.details]; });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="audit-log.csv"');
  res.send(require('../lib/reports').toCsv(['timestamp', 'action', 'details'], rows));
});

// --- CSV exports ---
function csv(res, name, content) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="' + name + '"');
  res.send(content);
}
router.get('/reports/export/orders.csv', function (req, res) {
  var db = store.read();
  var rows = (db.orders || []).map(function (o) {
    return [o.id, o.date, o.customer, o.paymentMode, o.status, o.coupon, o.subtotal, o.discount, o.tax, o.total];
  });
  csv(res, 'orders.csv', reports.toCsv(['id','date','customer','paymentMode','status','coupon','subtotal','discount','tax','total'], rows));
});
router.get('/reports/export/products.csv', function (req, res) {
  var db = store.read();
  var rows = (db.products || []).map(function (p) {
    return [p.id, p.sku, p.name, p.category, p.hsn, p.price, p.stock, p.reserved || 0, inventory.getSellableStock(p)];
  });
  csv(res, 'products.csv', reports.toCsv(['id','sku','name','category','hsn','price','stock','reserved','sellable'], rows));
});
router.get('/reports/export/customers.csv', function (req, res) {
  var db = store.read();
  var rows = ledger.listCustomers(db).map(function (c) {
    return [c.id, c.name, c.phone, c.type, c.gstin, c.creditLimit, c.openingBalance, c.totalBilled, c.totalSettled, c.balance];
  });
  csv(res, 'customers.csv', reports.toCsv(['id','name','phone','type','gstin','creditLimit','openingBalance','totalBilled','totalSettled','balance'], rows));
});

// --- Users (PIN roles; creation is admin-only via auth middleware when PINs enabled) ---
router.get('/users', function (req, res) {
  var db = store.read();
  res.json(require('../lib/auth').listUsers(db));
});
router.post('/users', function (req, res) {
  var db = store.read();
  var r = require('../lib/auth').createUser(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'USER_CREATED', r.user.name + ' (' + r.user.role + ')');
  res.status(201).json(r.user);
});
router.put('/users/:id', function (req, res) {
  var db = store.read();
  var r = require('../lib/auth').updateUser(db, req.params.id, req.body || {});
  if (!r.ok) return res.status(404).json({ error: r.error });
  audit(db, 'USER_UPDATED', r.user.name);
  res.json(r.user);
});
router.get('/auth/me', function (req, res) {
  var db = store.read();
  var user = require('../lib/auth').resolveUser(db, req);
  if (!user) return res.status(401).json({ error: 'No valid PIN' });
  res.json({ user: { name: user.name, role: user.role } });
});

// --- Admin backup / reset (key-gated like export) ---
function requireAdmin(req, res) {
  if (!config.adminKey || req.query.key !== config.adminKey) { res.sendStatus(403); return false; }
  return true;
}
router.get('/admin/backup', function (req, res) {
  if (!requireAdmin(req, res)) return;
  var db = store.read();
  res.setHeader('Content-Disposition', 'attachment; filename="shopledger-backup.json"');
  res.json(db);
});
// On-disk snapshot backups with rotation (see lib/backup.js).
router.get('/admin/backups', function (req, res) {
  if (!requireAdmin(req, res)) return;
  var dir = require('../lib/backup').backupDirFor(store.dbFile);
  res.json(require('../lib/backup').listBackups(dir));
});
router.post('/admin/backups', function (req, res) {
  if (!requireAdmin(req, res)) return;
  var db = store.read();
  var backup = require('../lib/backup');
  var created = backup.createBackup(db, backup.backupDirFor(store.dbFile));
  store.appendAudit(db, 'BACKUP_CREATED', created.name);
  store.write(db);
  res.status(201).json(created);
});
router.post('/admin/backups/:name/restore', function (req, res) {
  if (!requireAdmin(req, res)) return;
  var backup = require('../lib/backup');
  var parsed = backup.parseBackup(backup.backupDirFor(store.dbFile), req.params.name);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  store.appendAudit(parsed.db, 'BACKUP_RESTORED', parsed.name + ' restored by admin');
  store.write(parsed.db);
  res.json({ ok: true, restored: parsed.name });
});

router.post('/admin/archive', function (req, res) {
  if (!requireAdmin(req, res)) return;
  var db = store.read();
  var r = manage.archiveOrders(db, (req.body || {}).before || '');
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'ORDERS_ARCHIVED', r.archived + ' order(s) archived before ' + (req.body || {}).before);
  res.json(r);
});

router.post('/admin/restore-upload', function (req, res) {
  if (!requireAdmin(req, res)) return;
  var incoming = (req.body && req.body.db) || req.body || {};
  var validated = require('../lib/backup').validateDbData(incoming);
  if (!validated.ok) return res.status(400).json({ error: validated.error });
  store.appendAudit(validated.db, 'DB_RESTORED_UPLOAD', 'Database replaced from uploaded JSON by admin');
  store.write(validated.db);
  res.json({ ok: true, restoredFrom: 'upload' });
});

router.post('/admin/reset', function (req, res) {
  if (!requireAdmin(req, res)) return;
  var seed = JSON.parse(JSON.stringify(require('../lib/seed')));
  store.write(store.ensureStructure(seed));
  res.json({ ok: true, message: 'Database reset to starter data' });
});

module.exports = router;
