const test = require('node:test');
const assert = require('node:assert/strict');
const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');

const cases = [
  {
    id: 1001,
    coupon: '',
    items: [
      { price: 640, qty: 1, hsn: '1006' },
      { price: 500, qty: 1, hsn: '0405' }
    ],
    invoice: { subtotal: 1140, discount: 0, tax: 92, total: 1232, rates: [5, 12] },
    checkout: { subtotal: 1140, discount: 0, tax: 92, total: 1232, rates: [5, 12] }
  },
  {
    id: 1002,
    coupon: 'SAVE10',
    items: [{ price: 1000, qty: 1, hsn: '1006', gstRate: 5 }],
    invoice: { subtotal: 1000, discount: 100, tax: 45, total: 945, rates: [5] },
    checkout: { subtotal: 1000, discount: 100, tax: 45, total: 945, rates: [5] }
  },
  {
    id: 1004,
    coupon: 'SAVE10',
    items: [{ price: 2240, qty: 1, hsn: '0405', gstRate: 12 }],
    invoice: { subtotal: 2240, discount: 150, tax: 250.8, total: 2340.8, rates: [12] },
    checkout: { subtotal: 2240, discount: 150, tax: 250.8, total: 2340.8, rates: [12] }
  },
  {
    id: 1008,
    coupon: '',
    items: [
      { price: 400, qty: 2, hsn: '0902' },
      { price: 200, qty: 1, hsn: '0901' }
    ],
    invoice: { subtotal: 1000, discount: 0, tax: 180, total: 1180, rates: [18, 18] },
    checkout: { subtotal: 1000, discount: 0, tax: 180, total: 1180, rates: [18, 18] }
  }
];

function figures(result, lines) {
  return {
    subtotal: result.subtotal,
    discount: result.discount,
    tax: result.tax,
    total: result.total,
    rates: lines.map(line => line.gstPercent)
  };
}

for (const fixture of cases) {
  test('CURRENT BEHAVIOUR: order #' + fixture.id, () => {
    const order = { id: fixture.id, items: fixture.items, coupon: fixture.coupon };
    const printed = invoice.computeInvoiceFigures(order);
    const billed = pricing.computeTotals(order.items, order.coupon);
    assert.deepEqual(figures(printed, printed.rows), fixture.invoice);
    assert.deepEqual(figures(billed, billed.lines), fixture.checkout);
  });
}

test('REGRESSION: invoice matches checkout with capped SAVE10', () => {
  const fixture = cases.find(item => item.id === 1004);
  const printed = invoice.computeInvoiceFigures(fixture);
  const billed = pricing.computeTotals(fixture.items, fixture.coupon);
  assert.deepEqual(figures(printed, printed.rows), figures(billed, billed.lines));
});
