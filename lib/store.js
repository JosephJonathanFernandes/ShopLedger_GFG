var fs = require('fs');
var path = require('path');

var DB_FILE = process.env.SHOPLEDGER_DB
  ? path.resolve(process.env.SHOPLEDGER_DB)
  : path.join(__dirname, '..', 'data', 'db.json');

function ensureStructure(db) {
  if (!db.products) db.products = [];
  if (!db.orders) db.orders = [];
  if (!db.customers) db.customers = [];
  if (!db.settlements) db.settlements = [];
  if (!db.auditLog) db.auditLog = [];
  if (!db.purchases) db.purchases = [];
  if (!db.returns) db.returns = [];
  if (!db.expenses) db.expenses = [];
  if (!db.settings) db.settings = {};
  if (!db.notifications) db.notifications = [];
  if (!db.agentLog) db.agentLog = [];
  if (!db.coupons) db.coupons = [];
  if (!db.dayClosings) db.dayClosings = [];
  if (!db.priceHistory) db.priceHistory = [];
  if (!db.suppliers) db.suppliers = [];
  if (!db.supplierPayments) db.supplierPayments = [];
  if (!db.heldBills) db.heldBills = [];
  if (!db.shifts) db.shifts = [];
  if (!db.purchaseReturns) db.purchaseReturns = [];
  if (!db.stockTakes) db.stockTakes = [];
  if (!db.users) db.users = [];
  if (!db.idempotencyKeys) db.idempotencyKeys = {};
  if (!db.archivedOrders) db.archivedOrders = [];
  if (!db.purchaseOrders) db.purchaseOrders = [];
  if (!db.wastage) db.wastage = [];
  if (!db.rateContracts) db.rateContracts = [];
  if (!db.paymentPlans) db.paymentPlans = [];
  if (!db.salesmen) db.salesmen = [];
  if (!db.batches) db.batches = [];
  if (!db.vendors) db.vendors = [];
  if (!db.valuationSnapshots) db.valuationSnapshots = [];
  if (!db.nextOrderId) db.nextOrderId = 1001;
  if (!db.nextSettlementId) db.nextSettlementId = 501;
  if (!db.nextProductId) {
    db.nextProductId = db.products.reduce(function (m, p) { return Math.max(m, Number(p.id || 0)); }, 0) + 1;
  }
  if (!db.nextCustomerId) {
    db.nextCustomerId = db.customers.reduce(function (m, c) { return Math.max(m, Number(c.id || 0)); }, 0) + 1;
  }
  if (!db.nextPurchaseId) db.nextPurchaseId = 1;
  if (!db.nextReturnId) db.nextReturnId = 1;
  if (!db.nextExpenseId) db.nextExpenseId = 1;
  if (!db.nextNotificationId) db.nextNotificationId = 1;
  if (!db.nextSupplierId) db.nextSupplierId = 1;
  if (!db.nextSupplierPaymentId) db.nextSupplierPaymentId = 1;
  if (!db.nextHeldBillId) db.nextHeldBillId = 1;
  if (!db.nextShiftId) db.nextShiftId = 1;
  if (!db.nextPurchaseReturnId) db.nextPurchaseReturnId = 1;
  if (!db.nextStockTakeId) db.nextStockTakeId = 1;
  if (!db.nextUserId) db.nextUserId = 1;
  if (!db.nextPurchaseOrderId) db.nextPurchaseOrderId = 1;
  if (!db.nextWastageId) db.nextWastageId = 1;
  if (!db.nextRateContractId) db.nextRateContractId = 1;
  if (!db.nextPaymentPlanId) db.nextPaymentPlanId = 1;
  if (!db.nextSalesmanId) db.nextSalesmanId = 1;
  if (!db.nextBatchId) db.nextBatchId = 1;
  if (!db.nextVendorId) db.nextVendorId = 1;
  if (!db.nextSnapshotId) db.nextSnapshotId = 1;
  return db;
}

exports.ensureStructure = ensureStructure;
exports.dbFile = DB_FILE;

// In-process read cache keyed by file mtime+size. Hits return a deep clone so
// callers can mutate freely (unwritten mutations never leak into the cache);
// external file changes are picked up via the stat key.
var cache = null;
function statKey() {
  try {
    var st = fs.statSync(DB_FILE);
    return st.mtimeMs + ':' + st.size;
  } catch (e) { return null; }
}

exports.read = function () {
  var key = statKey();
  if (cache && key && cache.key === key) {
    return structuredClone(cache.db);
  }
  if (!fs.existsSync(DB_FILE)) {
    var seed = ensureStructure(require('./seed'));
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
    exports.write(seed);
    return seed;
  }
  var raw = fs.readFileSync(DB_FILE, 'utf8');
  var parsed = ensureStructure(JSON.parse(raw));
  cache = { key: statKey(), db: structuredClone(parsed) };
  return parsed;
};

exports.write = function (db) {
  ensureStructure(db);
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  var tmp = DB_FILE + '.tmp.json';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
  cache = { key: statKey(), db: structuredClone(db) };
};

exports.appendAudit = function (db, action, details) {
  if (!db.auditLog) db.auditLog = [];
  db.auditLog.unshift({
    ts: new Date().toISOString(),
    action: action,
    details: details || ''
  });
  if (db.auditLog.length > 500) {
    db.auditLog = db.auditLog.slice(0, 500);
  }
};
