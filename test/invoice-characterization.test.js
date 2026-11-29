var test = require('node:test');
var assert = require('node:assert/strict');

var pricing = require('../lib/pricing');
var tax = require('../lib/tax');
var coupons = require('../lib/coupons');
var invoice = require('../lib/invoice');
var reports = require('../lib/reports');

function makeOrder(overrides) {
  var order = {
    id: 42,
    date: '29/11/2026',
    customer: 'Test Customer',
    paymentMode: 'cash',
    status: 'completed',
    coupon: '',
    items: [{
      id: 1,
      sku: 'RICE-1',
      name: 'Sample Rice',
      hsn: '1006',
      price: 100,
      qty: 1
    }]
  };
  Object.assign(order, overrides || {});
  return order;
}

test('CURRENT BEHAVIOUR: pricing resolves the 1006 HSN slab and splits GST evenly', function () {
  var items = makeOrder().items;
  var totals = pricing.computeTotals(items, '');

  assert.equal(tax.getRateForItem(items[0]), 0.05);
  assert.equal(totals.subtotal, 100);
  assert.equal(totals.tax, 5);
  assert.equal(totals.cgst, 2.5);
  assert.equal(totals.sgst, 2.5);
  assert.equal(totals.total, 105);
});

test('invoice uses the HSN tax rate when an order line has no gstRate', function () {
  var figures = invoice.computeInvoiceFigures(makeOrder());

  assert.deepEqual({
    gstPercent: figures.rows[0].gstPercent,
    lineTax: figures.rows[0].lineTax,
    tax: figures.tax,
    cgst: figures.cgst,
    sgst: figures.sgst,
    total: figures.total
  }, { gstPercent: 5, lineTax: 5, tax: 5, cgst: 2.5, sgst: 2.5, total: 105 });
});

test('invoice and order totals apply a valid percent coupon consistently', function () {
  var order = makeOrder({
    coupon: 'SAVE10',
    items: [{ id: 1, sku: 'RICE-1', name: 'Sample Rice', hsn: '1006', price: 1000, qty: 1 }]
  });
  var ledgerFigures = pricing.computeTotals(order.items, order.coupon);
  var invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.deepEqual({
    discount: ledgerFigures.discount,
    tax: ledgerFigures.tax,
    total: ledgerFigures.total
  }, { discount: 100, tax: 45, total: 945 });
  assert.deepEqual({
    discount: invoiceFigures.discount,
    tax: invoiceFigures.tax,
    cgst: invoiceFigures.cgst,
    sgst: invoiceFigures.sgst,
    total: invoiceFigures.total
  }, { discount: 100, tax: 45, cgst: 22.5, sgst: 22.5, total: 945 });
});

test('invoice does not apply a coupon below its configured minimum subtotal', function () {
  var order = makeOrder({ coupon: 'FLAT50' });
  var figures = invoice.computeInvoiceFigures(order);

  assert.equal(coupons.validate(order.coupon, 100).valid, false);
  assert.deepEqual({ discount: figures.discount, tax: figures.tax, total: figures.total }, {
    discount: 0,
    tax: 5,
    total: 105
  });
});

test('invoice and pricing interpret decimal gstRate values consistently', function () {
  var items = [{ id: 1, name: 'Sample Rice', hsn: '1006', price: 100, qty: 1, gstRate: 0.05 }];
  var order = makeOrder({ items: items });

  assert.equal(tax.getRateForItem(items[0]), 0.05);
  assert.equal(pricing.computeTotals(items, '').tax, 5);
  assert.equal(invoice.computeInvoiceFigures(order).tax, 5);
});

test('invoice HTML matches the billed total and omits a false mismatch notice', function () {
  var order = makeOrder({ subtotal: 100, discount: 0, total: 105, tax: 5 });
  var html = invoice.render(order);

  assert.match(html, /Invoice Total/);
  assert.match(html, /\u20B9105\.00/);
  assert.match(html, /5%<\/td><td class="r">\u20B95\.00<\/td>/);
  assert.doesNotMatch(html, /Invoice computed total/);
});

test('CURRENT BEHAVIOUR: reconciliation reports stored ledger differences and skips cancelled orders', function () {
  var active = makeOrder({ subtotal: 100, discount: 0, tax: 4, total: 104 });
  var cancelled = makeOrder({
    id: 43,
    status: 'cancelled',
    subtotal: 100,
    discount: 0,
    tax: 5,
    total: 105
  });
  var result = reports.getGstReconciliation({ orders: [active, cancelled] });

  assert.equal(result.totalChecked, 1);
  assert.equal(result.mismatchCount, 1);
  assert.equal(result.rows[0].orderId, 42);
  assert.equal(result.rows[0].invoiceTax, 5);
  assert.equal(result.rows[0].ledgerTax, 4);
  assert.equal(result.rows[0].delta, 1);
});
