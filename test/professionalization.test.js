const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const store = require('../lib/store');

// Stub-free unit checks for the v2.8 professionalization surface.

test('store.audit passes on a consistent DB', () => {
  const db = {
    products: [{ id: 1, name: 'Rice' }],
    customers: [{ id: 1, name: 'Meera' }],
    suppliers: [{ id: 1, name: 'Acme' }],
    orders: [{ id: 1001, customerId: 1, items: [{ id: 1, qty: 1 }] }],
    archivedOrders: [],
    settlements: [{ id: 501, customerId: 1 }],
    purchases: [{ id: 1, productId: 1, supplierId: 1 }],
    supplierPayments: [{ id: 1, supplierId: 1 }],
    paymentPlans: [{ id: 1, customerId: 1 }],
    nextOrderId: 1002, nextProductId: 2, nextCustomerId: 2,
    nextSupplierId: 2, nextSettlementId: 502
  };
  const result = store.audit(db);
  assert.equal(result.ok, true);
  assert.equal(result.problemCount, 0);
});

test('store.audit flags dangling references and stale counters', () => {
  const db = {
    products: [{ id: 1, name: 'Rice' }],
    customers: [{ id: 1, name: 'Meera' }],
    suppliers: [],
    orders: [{ id: 1001, customerId: 999, items: [{ id: 777, qty: 1 }] }],
    archivedOrders: [],
    settlements: [{ id: 501, customerId: 888 }],
    purchases: [{ id: 1, productId: 555, supplierId: 444 }],
    supplierPayments: [{ id: 1, supplierId: 333 }],
    paymentPlans: [{ id: 1, customerId: 222 }],
    nextOrderId: 1001, nextProductId: 2, nextCustomerId: 2,
    nextSupplierId: 1, nextSettlementId: 502
  };
  const result = store.audit(db);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some(p => /missing customer 999/.test(p)));
  assert.ok(result.problems.some(p => /missing product 777/.test(p)));
  assert.ok(result.problems.some(p => /counter/.test(p)));
  assert.ok(result.problemCount >= 5);
});

test('repo ships professionalization artifacts', () => {
  const root = path.join(__dirname, '..');
  const required = [
    'package.json', 'package-lock.json', 'eslint.config.js', '.env.example',
    'Dockerfile', '.dockerignore', '.github/workflows/ci.yml',
    'docs/architecture.md', 'docs/deployment.md', 'CONTRIBUTING.md',
    'SECURITY.md', 'CHANGELOG.md', 'scripts/check.js', 'scripts/smoke.ps1'
  ];
  required.forEach(function (f) {
    assert.ok(fs.existsSync(path.join(root, f)), 'missing: ' + f);
  });
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.version, '2.8.0');
  assert.ok(pkg.scripts.check, 'check script present');
  assert.ok(pkg.scripts.lint, 'lint script present');
  assert.ok(pkg.scripts.smoke, 'smoke script present');
  assert.ok(!pkg.dependencies['body-parser'], 'body-parser removed (Express built-in JSON)');
});
