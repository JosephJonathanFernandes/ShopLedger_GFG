// Automation rules: evaluate shop state and raise notifications.
// Runs on demand (POST /api/automations/run) and optionally on a timer
// when AGENT_SCHEDULE_MS is set (see server.js).

var dates = require('./dates');
var inventory = require('./inventory');
var ledger = require('./ledger');
var reports = require('./reports');
var manage = require('./manage');

function money(n) { return 'Rs.' + Number(n || 0).toFixed(2); }

exports.RULES = [
  { name: 'restock_received', description: 'Informational: a purchase order was received (stock inward booked).' },
  { name: 'installment_due', description: 'Alert when a payment-plan installment is due today or overdue.' },
  { name: 'batch_expiring', description: 'Alert when a tracked stock batch expires within 30 days.' },
  { name: 'low_stock', description: 'Alert when a product is at/below its reorder level.' },
  { name: 'khata_near_limit', description: 'Alert when a customer balance reaches 80% of their credit limit.' },
  { name: 'gst_mismatch', description: 'Alert when invoice vs ledger GST reconciliation has mismatches.' },
  { name: 'pending_orders', description: 'Alert when orders are awaiting dispatch (pending status).' },
  { name: 'expiry_soon', description: 'Alert when products expire within 30 days (or are already expired).' },
  { name: 'overdue_dispatch', description: 'Alert when a pending order is past its delivery date.' },
  { name: 'birthday_today', description: 'Alert when a customer\'s birthday is today (from their DOB).' },
  { name: 'po_draft_created', description: 'Informational: a draft purchase order was auto-created from reorder suggestions after low-stock alerts.' },
  { name: 'stock_value_drop', description: 'Informational: total stock value at sell price.' }
];

exports.evaluate = function (db) {
  var alerts = [];
  var today = dates.today();

  inventory.lowStock(db.products || []).forEach(function (p) {
    alerts.push({
      key: 'low_stock:' + p.id + ':' + today,
      type: 'low_stock',
      ref: p.sku,
      title: (p.outOfStock ? 'Out of stock: ' : 'Low stock: ') + p.name,
      detail: p.sellable + ' sellable (reorder level ' + p.reorderLevel + ')',
      severity: p.outOfStock ? 'high' : 'medium'
    });
  });

  ledger.listCustomers(db).forEach(function (c) {
    if (c.balance > 0 && c.creditLimit && c.balance >= c.creditLimit * 0.8) {
      alerts.push({
        key: 'khata_near_limit:' + c.id + ':' + today,
        type: 'khata_near_limit',
        ref: String(c.id),
        title: 'Khata near limit: ' + c.name,
        detail: money(c.balance) + ' due of ' + money(c.creditLimit) + ' limit',
        severity: c.balance >= c.creditLimit ? 'high' : 'medium'
      });
    }
  });

  try {
    require('./core').expiringBatches(db, 30).forEach(function (b) {
      if (Number(b.qty || 0) <= 0) return;
      alerts.push({
        key: 'batch_expiring:' + b.id + ':' + today,
        type: 'batch_expiring',
        ref: b.batchNo,
        title: 'Batch expiring: ' + b.name + ' [' + b.batchNo + ']',
        detail: b.qty + ' units expire ' + b.expiryDate + ' (' + b.daysToExpiry + ' days)',
        severity: b.daysToExpiry < 0 ? 'high' : 'medium'
      });
    });
  } catch (e) {}

  (db.paymentPlans || []).forEach(function (plan) {
    if (plan.status !== 'active') return;
    var next = (plan.installments || []).filter(function (i) { return i.status !== 'paid'; })[0];
    if (!next) return;
    var dueKey = dates.comparableKey(next.dueDate);
    var todayKey2 = dates.comparableKey(today);
    if (dueKey && dueKey <= todayKey2) {
      alerts.push({
        key: 'installment_due:' + plan.id + ':' + next.n + ':' + today,
        type: 'installment_due',
        ref: String(plan.id),
        title: 'Installment due: ' + plan.customerName,
        detail: 'Plan #' + plan.id + ' installment #' + next.n + ' Rs.' + Number(next.amount).toFixed(2) + ' due ' + next.dueDate,
        severity: dueKey < todayKey2 ? 'high' : 'medium'
      });
    }
  });

  (db.customers || []).forEach(function (c) {
    if (!c.dob) return;
    var dob = String(c.dob).trim();
    var mmdd = null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(dob)) mmdd = dob.slice(5);
    else {
      var parts = dob.split('/');
      if (parts.length >= 2) mmdd = parts[1] + '/' + parts[0];
    }
    if (!mmdd) return;
    var tp = dates.today().split('/');
    if (mmdd === tp[1] + '/' + tp[0]) {
      alerts.push({
        key: 'birthday:' + c.id + ':' + today,
        type: 'birthday_today',
        ref: String(c.id),
        title: 'Birthday today: ' + c.name,
        detail: (c.phone ? 'Wish them at ' + c.phone : 'Wish them today'),
        severity: 'medium'
      });
    }
  });

  inventory.expiringSoon(db.products || [], 30).forEach(function (p) {
    alerts.push({
      key: 'expiry_soon:' + p.id + ':' + today,
      type: 'expiry_soon',
      ref: p.sku,
      title: (p.expired ? 'EXPIRED: ' : 'Expiring soon: ') + p.name,
      detail: 'Expiry ' + p.expiryDate + ' (' + (p.expired ? Math.abs(p.daysToExpiry) + ' day(s) overdue' : p.daysToExpiry + ' day(s) left') + '), ' + p.sellable + ' sellable',
      severity: p.expired ? 'high' : 'medium'
    });
  });

  var recon = reports.getGstReconciliation(db);
  if (recon.mismatchCount > 0) {
    alerts.push({
      key: 'gst_mismatch:' + today,
      type: 'gst_mismatch',
      ref: 'gst',
      title: 'GST reconciliation mismatches: ' + recon.mismatchCount,
      detail: 'Total delta ' + money(recon.totalDelta) + ' across ' + recon.totalChecked + ' orders',
      severity: 'high'
    });
  }

  var todayKey = dates.comparableKey(today);
  (db.orders || []).filter(function (o) { return o.status === 'pending' || o.status === 'dispatched'; }).forEach(function (o) {
    if (!o.deliveryDate) return;
    var dueKey = dates.comparableKey(o.deliveryDate);
    if (!dueKey || dueKey >= todayKey) return;
    alerts.push({
      key: 'overdue_dispatch:' + o.id + ':' + today,
      type: 'overdue_dispatch',
      ref: String(o.id),
      title: 'Overdue dispatch: Order #' + o.id + (o.token ? ' (Token #' + o.token + ')' : ''),
      detail: (o.customer || 'Walk-in') + ' — delivery was due ' + dates.normalizeDateKey(o.deliveryDate),
      severity: 'high'
    });
  });

  var pending = (db.orders || []).filter(function (o) { return o.status === 'pending' || o.status === 'dispatched'; });
  if (pending.length) {
    alerts.push({
      key: 'pending_orders:' + today,
      type: 'pending_orders',
      ref: 'orders',
      title: pending.length + ' order(s) pending dispatch',
      detail: pending.map(function (o) { return '#' + o.id; }).join(', '),
      severity: 'medium'
    });
  }

  return alerts;
};

exports.run = function (db) {
  if (!db.notifications) db.notifications = [];
  // Prune stale held bills (parked carts older than 7 days).
  var prunedHeldBills = 0;
  if (Array.isArray(db.heldBills) && db.heldBills.length) {
    var cutoff = Date.now() - 7 * 24 * 3600000;
    var beforeCount = db.heldBills.length;
    db.heldBills = db.heldBills.filter(function (b) {
      var t = b.createdAt ? new Date(b.createdAt).getTime() : NaN;
      return !(t && t < cutoff);
    });
    prunedHeldBills = beforeCount - db.heldBills.length;
  }
  var seen = {};
  db.notifications.forEach(function (n) { seen[n.key] = true; });
  var created = [];
  exports.evaluate(db).forEach(function (a) {
    if (seen[a.key]) return;
    var entry = {
      id: db.nextNotificationId++,
      key: a.key, type: a.type, ref: a.ref,
      title: a.title, detail: a.detail, severity: a.severity,
      date: dates.today(), ts: new Date().toISOString(), read: false
    };
    db.notifications.unshift(entry);
    created.push(entry);
  });
  // Auto-draft a purchase order when new low-stock alerts fire and no open PO exists.
  var createdPurchaseOrder = null;
  var hasLowStock = created.some(function (n) { return n.type === 'low_stock'; });
  var hasOpenPo = (db.purchaseOrders || []).some(function (po) { return po.status === 'draft' || po.status === 'ordered'; });
  if (hasLowStock && !hasOpenPo) {
    var poResult = manage.createPoFromSuggestions(db, {});
    if (poResult.ok) {
      createdPurchaseOrder = poResult.purchaseOrder;
      var poEntry = {
        id: db.nextNotificationId++,
        key: 'po_draft_created:' + createdPurchaseOrder.id,
        type: 'po_draft_created', ref: String(createdPurchaseOrder.id),
        title: 'Draft PO #' + createdPurchaseOrder.id + ' created from reorder suggestions',
        detail: createdPurchaseOrder.lines.length + ' line(s), est. Rs.' + Number(createdPurchaseOrder.total).toFixed(2),
        severity: 'medium',
        date: dates.today(), ts: new Date().toISOString(), read: false
      };
      db.notifications.unshift(poEntry);
      created.push(poEntry);
    }
  }
  if (db.notifications.length > 200) db.notifications = db.notifications.slice(0, 200);
  return { created: created, notifications: db.notifications, prunedHeldBills: prunedHeldBills, createdPurchaseOrder: createdPurchaseOrder };
};
