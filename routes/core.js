var express = require('express');
var store = require('../lib/store');
var core = require('../lib/core');

var router = express.Router();

function audit(db, action, details) { store.appendAudit(db, action, details); store.write(db); }

// --- Salesmen ---
router.get('/salesmen', function (req, res) {
  res.json(core.listSalesmen(store.read()));
});
router.post('/salesmen', function (req, res) {
  var db = store.read();
  var r = core.createSalesman(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'SALESMAN_CREATED', r.salesman.name);
  res.status(201).json(r.salesman);
});
router.put('/salesmen/:id', function (req, res) {
  var db = store.read();
  var r = core.updateSalesman(db, req.params.id, req.body || {});
  if (!r.ok) return res.status(404).json({ error: r.error });
  audit(db, 'SALESMAN_UPDATED', r.salesman.name);
  res.json(r.salesman);
});

// --- Product batches ---
router.get('/batches', function (req, res) {
  var db = store.read();
  if (req.query.expiring) {
    return res.json(core.expiringBatches(db, req.query.days ? Number(req.query.days) : 30));
  }
  res.json(core.listBatches(db, req.query.productId || null));
});
router.post('/batches', function (req, res) {
  var db = store.read();
  var r = core.createBatch(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'BATCH_CREATED', r.batch.name + ' ' + r.batch.batchNo + ' x' + r.batch.qty);
  res.status(201).json(r.batch);
});

// --- Vendors ---
router.get('/vendors', function (req, res) {
  res.json(core.listVendors(store.read(), req.query.type || null));
});
router.post('/vendors', function (req, res) {
  var db = store.read();
  var r = core.createVendor(db, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  audit(db, 'VENDOR_CREATED', r.vendor.name);
  res.status(201).json(r.vendor);
});
router.put('/vendors/:id', function (req, res) {
  var db = store.read();
  var r = core.updateVendor(db, req.params.id, req.body || {});
  if (!r.ok) return res.status(404).json({ error: r.error });
  audit(db, 'VENDOR_UPDATED', r.vendor.name);
  res.json(r.vendor);
});

// --- Data integrity audit ---
router.get('/admin/audit-data', function (req, res) {
  var db = store.read();
  res.json(store.audit(db));
});

// --- Valuation snapshots ---
router.get('/reports/valuation-snapshots', function (req, res) {
  res.json(core.listSnapshots(store.read()));
});
router.post('/reports/valuation-snapshots', function (req, res) {
  var db = store.read();
  var snap = core.stockValuationSnapshot(db, (req.body || {}).label || '');
  audit(db, 'VALUATION_SNAPSHOT', 'Snapshot #' + snap.id + ' (' + snap.rows.length + ' SKUs)');
  res.status(201).json(snap);
});

module.exports = router;
