var test = require('node:test');
var assert = require('node:assert/strict');
var pricing = require('../lib/pricing');
var invoice = require('../lib/invoice');
var reports = require('../lib/reports');

function makeOrder(id, items, coupon) {
  var ledgerFigures = pricing.computeTotals(items, coupon || '');
  return {
    id: id,
    date: '2026-11-29',
    customer: 'In-memory customer',
    coupon: coupon || '',
    items: items,
    subtotal: ledgerFigures.subtotal,
    discount: ledgerFigures.discount,
    tax: ledgerFigures.tax,
    total: ledgerFigures.total
  };
}

test('invoice figures match the order ledger for mixed HSN rates and a coupon', function () {
  var items = [
    { id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 },
    { id: 2, name: 'Ghee', hsn: '0405', price: 100, qty: 1 },
    { id: 3, name: 'Tea', hsn: '0902', price: 100, qty: 1 }
  ];
  var order = makeOrder(1001, items, 'WELCOME');
  var ledgerFigures = pricing.computeTotals(items, 'WELCOME');
  var invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.equal(invoiceFigures.subtotal, ledgerFigures.subtotal);
  assert.equal(invoiceFigures.discount, ledgerFigures.discount);
  assert.equal(invoiceFigures.tax, ledgerFigures.tax);
  assert.equal(invoiceFigures.cgst, ledgerFigures.cgst);
  assert.equal(invoiceFigures.sgst, ledgerFigures.sgst);
  assert.equal(invoiceFigures.total, ledgerFigures.total);
  assert.deepEqual(invoiceFigures.rows.map(function (row) {
    return { gstPercent: row.gstPercent, lineTax: row.lineTax };
  }), ledgerFigures.lines.map(function (line) {
    return { gstPercent: line.gstPercent, lineTax: line.tax };
  }));
});

test('invoice preserves the figures recorded for an order whose coupon later expires', function () {
  var items = [{ id: 8, name: 'Tea', hsn: '0902', price: 1000, qty: 1 }];
  var order = {
    id: 1008,
    date: '2026-11-29',
    customer: 'In-memory customer',
    coupon: 'DIWALI20',
    items: items,
    subtotal: 1000,
    discount: 200,
    tax: 144,
    total: 944
  };
  var invoiceFigures = invoice.computeInvoiceFigures(order);
  var reconciliation = reports.getGstReconciliation({ orders: [order] });

  assert.equal(invoiceFigures.subtotal, 1000);
  assert.equal(invoiceFigures.discount, 200);
  assert.equal(invoiceFigures.tax, 144);
  assert.equal(invoiceFigures.cgst, 72);
  assert.equal(invoiceFigures.sgst, 72);
  assert.equal(invoiceFigures.total, 944);
  assert.equal(invoiceFigures.rows[0].lineTax, 144);
  assert.equal(reconciliation.mismatchCount, 0);
});

test('invoice uses the HSN slab and matches the order GST split', function () {
  var items = [{ id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 }];
  var ledgerFigures = pricing.computeTotals(items, '');
  var order = makeOrder(1, items, '');
  var invoiceFigures = invoice.computeInvoiceFigures(order);
  var html = invoice.render(order);

  assert.equal(ledgerFigures.tax, 5);
  assert.equal(ledgerFigures.cgst, 2.5);
  assert.equal(ledgerFigures.sgst, 2.5);
  assert.equal(ledgerFigures.total, 105);
  assert.equal(invoiceFigures.tax, 5);
  assert.equal(invoiceFigures.cgst, 2.5);
  assert.equal(invoiceFigures.sgst, 2.5);
  assert.equal(invoiceFigures.rows[0].gstPercent, 5);
  assert.equal(invoiceFigures.rows[0].lineTax, 5);
  assert.equal(invoiceFigures.total, 105);
  assert.match(html, /GST Amt/);
  assert.match(html, /CGST \+ SGST \(Total GST\)/);
  assert.doesNotMatch(html, /differs from Order Ledger recorded total/);
});

test('invoice applies percent coupon to the same subtotal as the order ledger', function () {
  var items = [{ id: 2, name: 'Tea', hsn: '0902', price: 100, qty: 1 }];
  var order = makeOrder(2, items, 'WELCOME');
  var ledgerFigures = pricing.computeTotals(items, 'WELCOME');
  var invoiceFigures = invoice.computeInvoiceFigures(order);
  var reconciliation = reports.getGstReconciliation({ orders: [order] });

  assert.equal(ledgerFigures.discount, 5);
  assert.equal(ledgerFigures.tax, 17.1);
  assert.equal(ledgerFigures.total, 112.1);
  assert.equal(invoiceFigures.discount, 5);
  assert.equal(invoiceFigures.tax, 17.1);
  assert.equal(invoiceFigures.total, 112.1);
  assert.equal(reconciliation.totalChecked, 1);
  assert.equal(reconciliation.mismatchCount, 0);
  assert.equal(reconciliation.rows[0].delta, 0);
  assert.equal(reconciliation.rows[0].matched, true);
});

test('invoice respects the SAVE10 discount cap and calculates GST after discount', function () {
  var items = [{ id: 3, name: 'Tea', hsn: '0902', price: 2000, qty: 1 }];
  var order = makeOrder(3, items, 'SAVE10');
  var ledgerFigures = pricing.computeTotals(items, 'SAVE10');
  var invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.equal(ledgerFigures.discount, 150);
  assert.equal(ledgerFigures.tax, 333);
  assert.equal(ledgerFigures.total, 2183);
  assert.equal(invoiceFigures.discount, 150);
  assert.equal(invoiceFigures.tax, 333);
  assert.equal(invoiceFigures.cgst, 166.5);
  assert.equal(invoiceFigures.sgst, 166.5);
  assert.equal(invoiceFigures.total, 2183);
});

test('invoice handles decimal gstRate values consistently with pricing', function () {
  var items = [{ id: 4, name: 'Rice', hsn: '1006', gstRate: 0.05, price: 100, qty: 1 }];
  var order = makeOrder(4, items, '');
  var ledgerFigures = pricing.computeTotals(items, '');
  var invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.equal(ledgerFigures.tax, 5);
  assert.equal(ledgerFigures.total, 105);
  assert.equal(invoiceFigures.tax, 5);
  assert.equal(invoiceFigures.rows[0].gstPercent, 5);
  assert.equal(invoiceFigures.total, 105);
});

test('invoice rounds GST per line consistently with pricing', function () {
  var items = [
    { id: 5, name: 'Small item A', price: 0.02, qty: 1 },
    { id: 6, name: 'Small item B', price: 0.02, qty: 1 },
    { id: 7, name: 'Small item C', price: 0.02, qty: 1 }
  ];
  var order = makeOrder(5, items, '');
  var ledgerFigures = pricing.computeTotals(items, '');
  var invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.equal(ledgerFigures.subtotal, 0.06);
  assert.equal(ledgerFigures.tax, 0);
  assert.equal(ledgerFigures.total, 0.06);
  assert.deepEqual(invoiceFigures.rows.map(function (row) { return row.lineTax; }), [0, 0, 0]);
  assert.equal(invoiceFigures.tax, 0);
  assert.equal(invoiceFigures.total, 0.06);
});
