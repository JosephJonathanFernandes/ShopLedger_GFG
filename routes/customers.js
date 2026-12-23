var express = require('express');
var store = require('../lib/store');
var ledger = require('../lib/ledger');

var router = express.Router();

router.get('/customers', function (req, res) {
  var db = store.read();
  res.json({
    customers: ledger.listCustomers(db),
    settlements: (db.settlements || []).slice(0, 25)
  });
});

// Per-customer contract prices: PUT {prices: {productId: price|null to remove}}
router.put('/customers/:id/prices', function (req, res) {
  var db = store.read();
  var customer = ledger.findCustomer(db, req.params.id);
  if (!customer) return res.status(404).json({ error: 'Customer not found' });
  var result = ledger.setContractPrices(db, req.params.id, ((req.body || {}).prices || {}));
  if (!result.ok) return res.status(400).json({ error: result.error });
  store.appendAudit(db, 'CONTRACT_PRICES_SET', customer.name + ' priceList updated');
  store.write(db);
  res.json({ customerId: customer.id, name: customer.name, priceList: result.priceList });
});

router.get('/customers/:id/statement', function (req, res) {
  var db = store.read();
  var stmt = ledger.getStatement(db, req.params.id);
  if (!stmt) return res.status(404).json({ error: 'Customer not found' });
  if (req.query.format === 'html') {
    return res.send(ledger.renderStatementHtml(stmt));
  }
  res.json(stmt);
});

router.post('/customers/:id/settle', function (req, res) {
  var db = store.read();
  var body = req.body || {};

  // Pass amount directly from request payload
  var result = ledger.recordSettlement(
    db,
    req.params.id,
    body.amount,
    body.mode || 'upi',
    body.note || '',
    body.idempotencyKey || ''
  );

  if (!result.ok) {
    return res.status(400).json({ error: result.error });
  }

  store.appendAudit(
    db,
    'KHATA_SETTLEMENT',
    result.customer.name + ' settled ₹' + body.amount + ' via ' + (body.mode || 'upi').toUpperCase()
  );
  store.write(db);

  res.status(result.idempotent ? 200 : 201).json(result);
});

module.exports = router;
