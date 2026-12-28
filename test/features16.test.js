const test = require('node:test');
const assert = require('node:assert/strict');
const manage = require('../lib/manage');
const reports = require('../lib/reports');
const automations = require('../lib/automations');
const agent = require('../lib/agent');
const ordersLib = require('../lib/orders');
const dates = require('../lib/dates');

function baseDb() {
  return {
    products: [
      { id: 1, sku: 'A1', name: 'Rice', hsn: '1006', price: 100, costPrice: 80, stock: 20, reserved: 0, reorderLevel: 2, unit: 'bag', category: 'Staples' },
      { id: 2, sku: 'B1', name: 'Oil', hsn: '1512', price: 200, costPrice: 150, stock: 10, reserved: 0, reorderLevel: 2, unit: 'btl', category: 'Oils' }
    ],
    customers: [
      { id: 1, name: 'Meera', phone: '98230', type: 'Retail', gstin: '', creditLimit: 50000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0, active: true, creditDays: 30 }
    ],
    orders: [], settlements: [], purchases: [], returns: [], expenses: [], auditLog: [],
    notifications: [], agentLog: [], coupons: [], dayClosings: [], priceHistory: [],
    suppliers: [], supplierPayments: [], heldBills: [], shifts: [], purchaseReturns: [], stockTakes: [],
    users: [], archivedOrders: [], purchaseOrders: [], wastage: [], rateContracts: [], paymentPlans: [], idempotencyKeys: {},
    nextOrderId: 1001, nextSettlementId: 501, nextProductId: 3, nextCustomerId: 2,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1, nextNotificationId: 1,
    nextSupplierId: 1, nextSupplierPaymentId: 1, nextHeldBillId: 1, nextShiftId: 1,
    nextPurchaseReturnId: 1, nextStockTakeId: 1, nextUserId: 1, nextPurchaseOrderId: 1,
    nextWastageId: 1, nextRateContractId: 1, nextPaymentPlanId: 1
  };
}

test('rate contracts: locked rate applies when requested, expires by validUntil', () => {
  const db = baseDb();
  const sup = manage.createSupplier(db, { name: 'Acme' }).supplier;
  const set = manage.setRateContract(db, { supplierId: sup.id, productId: 1, rate: 75, validUntil: '31/12/2099' });
  assert.equal(set.ok, true);
  assert.equal(set.updated, false);
  // update in place
  const upd = manage.setRateContract(db, { supplierId: sup.id, productId: 1, rate: 72 });
  assert.equal(upd.updated, true);
  assert.equal(db.rateContracts.length, 1);
  assert.equal(manage.rateFor(db, sup.id, 1), 72);

  // purchase without the flag uses given cost; with flag uses contract rate
  const plain = manage.recordPurchase(db, { productId: 1, qty: 2, unitCost: 999, supplierId: sup.id });
  assert.equal(plain.purchase.unitCost, 999);
  const locked = manage.recordPurchase(db, { productId: 1, qty: 2, unitCost: 999, supplierId: sup.id, useContractRate: true });
  assert.equal(locked.purchase.unitCost, 72);
  assert.equal(db.products[0].costPrice, 72);

  // expired contract no longer applies
  manage.setRateContract(db, { supplierId: sup.id, productId: 1, rate: 50, validUntil: '01/01/2020' });
  assert.equal(manage.rateFor(db, sup.id, 1), null);
  const after = manage.recordPurchase(db, { productId: 1, qty: 1, unitCost: 999, supplierId: sup.id, useContractRate: true });
  assert.equal(after.purchase.unitCost, 999);

  // validation
  assert.equal(manage.setRateContract(db, { supplierId: 999, productId: 1, rate: 10 }).ok, false);
  assert.equal(manage.setRateContract(db, { supplierId: sup.id, productId: 999, rate: 10 }).ok, false);
  assert.equal(manage.setRateContract(db, { supplierId: sup.id, productId: 1, rate: 0 }).ok, false);
});

test('payment plans: schedule, pay-next, completion, due alerts', () => {
  const db = baseDb();
  const r = manage.createPaymentPlan(db, { customerId: 1, total: 1000, installments: 3, nextDue: '01/01/2027', intervalDays: 30 });
  assert.equal(r.ok, true);
  const plan = r.plan;
  assert.equal(plan.installments.length, 3);
  assert.equal(plan.installments[0].amount, 333.33);
  assert.equal(plan.installments[2].amount, 333.34); // remainder on last
  assert.equal(plan.installments[0].dueDate, '01/01/2027');
  assert.equal(plan.installments[1].dueDate, '31/01/2027');

  const p1 = manage.payInstallment(db, plan.id, { mode: 'cash' });
  assert.equal(p1.ok, true);
  assert.equal(p1.summary.paidCount, 1);
  assert.equal(p1.summary.balance, 666.67);
  manage.payInstallment(db, plan.id, {});
  const p3 = manage.payInstallment(db, plan.id, {});
  assert.equal(p3.summary.balance, 0);
  assert.equal(db.paymentPlans[0].status, 'completed');
  assert.equal(manage.payInstallment(db, plan.id, {}).ok, false);

  // validation
  assert.equal(manage.createPaymentPlan(db, { customerId: 1, total: 100, installments: 1 }).ok, false);
  assert.equal(manage.createPaymentPlan(db, { customerId: 1, total: 100, installments: 25 }).ok, false);
  assert.equal(manage.createPaymentPlan(db, { customerId: 999, total: 100, installments: 3 }).ok, false);
  assert.equal(manage.createPaymentPlan(db, { customerId: 1, total: 0, installments: 3 }).ok, false);

  // due alert fires when next installment is due today/past
  const db2 = baseDb();
  manage.createPaymentPlan(db2, { customerId: 1, total: 300, installments: 3, nextDue: dates.today(), intervalDays: 30 });
  const alerts = automations.evaluate(db2).filter(a => a.type === 'installment_due');
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].title, /Meera/);
});

test('delivery sheet groups charges by rider and lists rows', () => {
  const db = baseDb();
  const o1 = ordersLib.add(db, { customer: 'A', status: 'pending', items: [], total: 500, subtotal: 500, discount: 0, tax: 0, date: dates.today() });
  ordersLib.dispatch(db, o1.id, 'Suresh', 40);
  const o2 = ordersLib.add(db, { customer: 'B', status: 'pending', items: [], total: 300, subtotal: 300, discount: 0, tax: 0, date: dates.today() });
  ordersLib.dispatch(db, o2.id, 'Suresh', 20);
  const o3 = ordersLib.add(db, { customer: 'C', status: 'completed', items: [], total: 900, subtotal: 900, discount: 0, tax: 0, date: dates.today() }); // never dispatched -> excluded

  const sheet = reports.getDeliverySheet(db, {});
  assert.equal(sheet.rows.length, 2);
  assert.equal(sheet.totalCharges, 60);
  assert.equal(sheet.byPerson[0].assignedTo, 'Suresh');
  assert.equal(sheet.byPerson[0].deliveries, 2);
  assert.equal(sheet.byPerson[0].charges, 60);
});

test('supplier overpayment shows as negative payable (advance)', () => {
  const db = baseDb();
  const sup = manage.createSupplier(db, { name: 'Acme' }).supplier;
  manage.recordPurchase(db, { productId: 1, qty: 1, unitCost: 100, supplierId: sup.id });
  manage.recordSupplierPayment(db, sup.id, { amount: 150, mode: 'cash' });
  const listed = manage.listSuppliers(db).find(s => s.id === sup.id);
  assert.equal(listed.payable, -50);
});

test('agent skills: create plan / pay installment / rate contract are confirmation-gated', () => {
  const db = baseDb();
  const sup = manage.createSupplier(db, { name: 'Acme' }).supplier;
  const planPreview = agent.runSkill(db, 'create_payment_plan', { customerId: 1, total: 900, installments: 3 }, {});
  assert.equal(planPreview.needsConfirmation, true);
  const created = agent.runSkill(db, 'create_payment_plan', { customerId: 1, total: 900, installments: 3 }, { confirm: true });
  assert.equal(created.ok, true);
  const payPreview = agent.runSkill(db, 'pay_installment', { planId: created.data.id }, {});
  assert.equal(payPreview.needsConfirmation, true);
  const paid = agent.runSkill(db, 'pay_installment', { planId: created.data.id }, { confirm: true });
  assert.equal(paid.ok, true);
  const rc = agent.runSkill(db, 'set_rate_contract', { supplierId: sup.id, product: 'Rice', rate: 70 }, { confirm: true });
  assert.equal(rc.ok, true);
  assert.match(rc.text, /Rice/);
  assert.equal(agent.parseIntent(db, 'create installment plan for Meera 3000 in 3 installments').skill, 'create_payment_plan');
});
