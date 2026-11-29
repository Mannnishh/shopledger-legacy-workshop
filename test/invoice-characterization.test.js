'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const pricing = require('../lib/pricing');
const invoice = require('../lib/invoice');
const reports = require('../lib/reports');
const config = require('../config');

test('invoice figures use the same HSN slab, tax split, and total as order pricing', function () {
  const items = [{ id: 1, name: 'Rice', sku: 'RICE-1', hsn: '1006', gstRate: 0.05, price: 100, qty: 1 }];
  const billed = pricing.computeTotals(items, '');
  const invoiceFigures = invoice.computeInvoiceFigures({ items: items, coupon: '' });

  assert.equal(billed.tax, 5);
  assert.equal(billed.total, 105);
  assert.equal(invoiceFigures.rows[0].gstPercent, 5);
  assert.equal(invoiceFigures.rows[0].lineTax, 5);
  assert.equal(invoiceFigures.tax, billed.tax);
  assert.equal(invoiceFigures.cgst, billed.cgst);
  assert.equal(invoiceFigures.sgst, billed.sgst);
  assert.equal(invoiceFigures.total, billed.total);
});

test('invoice figures use the capped SAVE10 discount and post-discount GST from order pricing', function () {
  const items = [{ id: 8, name: 'Tea', sku: 'TEA-1', hsn: '0902', gstRate: 0.18, price: 2000, qty: 1 }];
  const billed = pricing.computeTotals(items, 'SAVE10');
  const invoiceFigures = invoice.computeInvoiceFigures({ items: items, coupon: 'SAVE10', discount: billed.discount });

  assert.equal(billed.discount, 150);
  assert.equal(billed.tax, 333);
  assert.equal(billed.total, 2183);

  assert.equal(invoiceFigures.discount, billed.discount);
  assert.equal(invoiceFigures.tax, billed.tax);
  assert.equal(invoiceFigures.total, billed.total);
  assert.equal(invoiceFigures.rows[0].lineTax, billed.lines[0].tax);
});

test('invoice figures use the GST rate saved on an order line if the HSN slab changes', function () {
  const items = [{ id: 1, name: 'Rice', sku: 'RICE-1', hsn: '1006', gstRate: 0.05, price: 100, qty: 1 }];
  const billed = pricing.computeTotals(items, '');
  const originalRate = config.tax.hsnSlabs['1006'];
  let invoiceFigures;

  try {
    config.tax.hsnSlabs['1006'] = 18;
    invoiceFigures = invoice.computeInvoiceFigures({ items: items, coupon: '' });
  } finally {
    config.tax.hsnSlabs['1006'] = originalRate;
  }

  assert.equal(invoiceFigures.rows[0].gstPercent, 5);
  assert.equal(invoiceFigures.tax, billed.tax);
  assert.equal(invoiceFigures.total, billed.total);
});

test('invoice figures preserve a stored discount after its coupon is inactive', function () {
  const items = [{ id: 8, name: 'Tea', sku: 'TEA-1', hsn: '0902', gstRate: 0.18, price: 1000, qty: 1 }];
  const billed = pricing.computeTotals(items, '', 200);
  const invoiceFigures = invoice.computeInvoiceFigures({
    items: items,
    coupon: 'DIWALI20',
    discount: billed.discount
  });

  assert.equal(billed.discount, 200);
  assert.equal(invoiceFigures.discount, billed.discount);
  assert.equal(invoiceFigures.tax, billed.tax);
  assert.equal(invoiceFigures.total, billed.total);
  assert.equal(invoiceFigures.rows[0].lineTax, billed.lines[0].tax);
});

test('orders with coupon codes but no stored discount are not recalculated from live coupon rules', function () {
  const order = {
    items: [{ id: 8, name: 'Tea', hsn: '0902', gstRate: 0.18, price: 1000, qty: 1 }],
    coupon: 'SAVE10',
    subtotal: 1000,
    tax: 162,
    total: 1062
  };
  const invoiceFigures = invoice.computeInvoiceFigures(order);
  const result = reports.getGstReconciliation({ orders: [order] });

  assert.equal(invoiceFigures.discount, null);
  assert.equal(invoiceFigures.verified, false);
  assert.equal(result.mismatchCount, 0);
  assert.equal(result.unverifiedCount, 1);
  assert.match(invoice.render(order), /recorded discount is missing or invalid/);
});

test('orders with malformed saved discounts remain unverified without live coupon recalculation', function () {
  const order = {
    items: [{ id: 8, name: 'Tea', hsn: '0902', gstRate: 0.18, price: 1000, qty: 1 }],
    coupon: 'SAVE10',
    subtotal: 1000,
    discount: 'not-a-number',
    tax: 180,
    total: 1180
  };
  const invoiceFigures = invoice.computeInvoiceFigures(order);
  const result = reports.getGstReconciliation({ orders: [order] });

  assert.equal(invoiceFigures.discount, null);
  assert.equal(invoiceFigures.verified, false);
  assert.equal(result.mismatchCount, 0);
  assert.equal(result.unverifiedCount, 1);
  assert.equal(result.rows[0].matched, false);
  assert.equal(result.rows[0].reconciled, false);
  assert.equal(invoiceFigures.rows[0].gstPercent, 18);
  assert.equal(invoiceFigures.rows[0].lineTax, null);
});

test('orders without line items keep recorded totals and remain unverified', function () {
  const order = {
    id: 48,
    items: [],
    coupon: '',
    subtotal: 200,
    discount: 0,
    tax: 10,
    total: 210
  };
  const figures = invoice.computeInvoiceFigures(order);
  const result = reports.getGstReconciliation({ orders: [order] });

  assert.equal(figures.total, 210);
  assert.equal(figures.tax, 10);
  assert.equal(figures.verified, false);
  assert.equal(result.unverifiedCount, 1);
  assert.equal(result.rows[0].invoiceTotal, 210);
  assert.equal(result.rows[0].delta, null);
  assert.match(invoice.render(order), /Order line items were not saved/);
});

test('reconciliation does not mark nonnumeric ledger GST as matched', function () {
  const order = {
    id: 49,
    items: [{ id: 1, name: 'Rice', hsn: '1006', gstRate: 0.05, price: 100, qty: 1 }],
    coupon: '',
    subtotal: 100,
    discount: 0,
    tax: 'invalid',
    total: 105
  };
  const result = reports.getGstReconciliation({ orders: [order] });

  assert.equal(result.mismatchCount, 0);
  assert.equal(result.unverifiedCount, 1);
  assert.equal(result.rows[0].reconciled, false);
  assert.equal(result.rows[0].matched, false);
  assert.match(invoice.render(order), /Recorded billing data unavailable/);
});

test('empty historical orders without a saved subtotal remain unverified without invented zero subtotals', function () {
  const order = { items: [], coupon: '', discount: 0, tax: 10, total: 110 };
  const figures = invoice.computeInvoiceFigures(order);
  const result = reports.getGstReconciliation({ orders: [order] });

  assert.equal(figures.subtotal, null);
  assert.equal(figures.tax, 10);
  assert.equal(figures.total, 110);
  assert.equal(figures.arithmeticDelta, null);
  assert.equal(result.mismatchCount, 0);
  assert.equal(result.unverifiedCount, 1);
  assert.equal(result.rows[0].mismatch, false);
});

test('legacy invoice resolves GST from HSN when no rate snapshot was saved', function () {
  const items = [{ id: 12, name: 'Kokum Sherbet', sku: 'KOK-1', hsn: '2106', price: 500, qty: 1 }];
  const order = {
    items: items,
    coupon: '',
    subtotal: 500,
    discount: 0,
    tax: 90,
    total: 590
  };
  const originalRate = config.tax.hsnSlabs['2106'];
  let invoiceFigures;
  let html;

  try {
    config.tax.hsnSlabs['2106'] = 12;
    invoiceFigures = invoice.computeInvoiceFigures(order);
    html = invoice.render(order);
  } finally {
    config.tax.hsnSlabs['2106'] = originalRate;
  }

  assert.equal(invoiceFigures.tax, 60);
  assert.equal(invoiceFigures.total, 560);
  assert.equal(invoiceFigures.verified, false);
  assert.equal(invoiceFigures.estimated, true);
  assert.equal(invoiceFigures.rows[0].gstPercent, 12);
  assert.equal(invoiceFigures.rows[0].lineTax, 60);
  assert.match(html, /Current HSN-rate estimate \(₹560\.00\)/);
  assert.match(html, /CGST \+ SGST \(Total GST\)<\/td><td class="r">₹90\.00/);
  assert.match(html, /Invoice Total<\/td><td class="r">₹590\.00/);
  assert.match(html, /GST is estimated using the current HSN rates/);
});

test('legacy invoice calculates GST from HSN but flags missing recorded billing figures', function () {
  const order = {
    items: [{ id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
    coupon: '',
    subtotal: 100,
    discount: 0
  };
  const originalRate = config.tax.hsnSlabs['1006'];
  let invoiceFigures;
  let html;

  try {
    config.tax.hsnSlabs['1006'] = 18;
    invoiceFigures = invoice.computeInvoiceFigures(order);
    html = invoice.render(order);
  } finally {
    config.tax.hsnSlabs['1006'] = originalRate;
  }

  assert.equal(invoiceFigures.tax, 18);
  assert.equal(invoiceFigures.total, 118);
  assert.match(html, /Recorded billing data unavailable/);
  assert.match(html, /estimated using current HSN rates because historical line rates were not saved/);
  assert.match(html, /Invoice Total<\/td><td class="r">.*₹-<\/td>/);
});

test('GST reconciliation marks inconsistent legacy totals as mismatches', function () {
  const db = {
    orders: [{
      id: 43,
      items: [{ id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
      coupon: '',
      subtotal: 100,
      discount: 0,
      tax: 5,
      total: 110
    }]
  };
  const result = reports.getGstReconciliation(db);

  assert.equal(result.unverifiedCount, 1);
  assert.equal(result.mismatchCount, 1);
  assert.equal(result.rows[0].verified, false);
  assert.equal(result.rows[0].estimated, true);
  assert.equal(result.rows[0].matched, false);
  assert.equal(result.rows[0].mismatch, true);
  assert.equal(result.rows[0].reconciled, false);
  assert.equal(result.rows[0].delta, -5);
  assert.equal(result.rows[0].arithmeticDelta, -5);
  assert.match(invoice.render(db.orders[0]), /Current HSN-rate estimate/);
});

test('GST reconciliation detects legacy subtotals that disagree with their line items', function () {
  const db = {
    orders: [{
      id: 44,
      items: [{ id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
      coupon: '',
      subtotal: 120,
      discount: 0,
      tax: 5,
      total: 125
    }]
  };
  const result = reports.getGstReconciliation(db);
  const html = invoice.render(db.orders[0]);

  assert.equal(result.mismatchCount, 1);
  assert.equal(result.rows[0].mismatch, true);
  assert.equal(result.rows[0].delta, -20);
  assert.equal(result.rows[0].subtotalDelta, -20);
  assert.match(html, /Calculated line subtotal is &#8377;100\.00, while recorded subtotal is &#8377;120\.00/);
});

test('GST reconciliation leaves orders with missing recorded tax or total unverified', function () {
  const db = {
    orders: [{
      id: 45,
      items: [{ id: 1, name: 'Rice', hsn: '1006', gstRate: 0.05, price: 100, qty: 1 }],
      coupon: '',
      subtotal: 100,
      discount: 0
    }]
  };
  const result = reports.getGstReconciliation(db);

  assert.equal(result.mismatchCount, 0);
  assert.equal(result.unverifiedCount, 1);
  assert.equal(result.rows[0].reconciled, false);
  assert.equal(result.rows[0].matched, false);
  assert.equal(result.rows[0].ledgerTax, null);
  assert.equal(result.rows[0].ledgerTotal, null);
  assert.equal(result.rows[0].delta, null);
  const html = invoice.render(db.orders[0]);
  assert.match(html, /Recorded billing data unavailable/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});

test('unreconciled orders do not contribute to verified aggregate variance', function () {
  const result = reports.getGstReconciliation({ orders: [{
    id: 50, items: [{ name: 'Rice', hsn: '1006', gstRate: 0.05, price: 100, qty: 1 }],
    coupon: '', subtotal: 100, discount: 0, tax: null, total: 120
  }] });
  assert.equal(result.mismatchCount, 1);
  assert.equal(result.unverifiedCount, 1);
  assert.equal(result.rows[0].delta, -15);
  assert.equal(result.totalDelta, null);
});

test('GST reconciliation detects subtotal mismatches when GST rate snapshots exist', function () {
  const db = {
    orders: [{
      id: 46,
      items: [{ id: 1, name: 'Rice', hsn: '1006', gstRate: 0.05, price: 100, qty: 1 }],
      coupon: '',
      subtotal: 120,
      discount: 0,
      tax: 5,
      total: 105
    }]
  };
  const result = reports.getGstReconciliation(db);

  assert.equal(result.mismatchCount, 1);
  assert.equal(result.unverifiedCount, 0);
  assert.equal(result.rows[0].reconciled, true);
  assert.equal(result.rows[0].subtotalDelta, -20);
  assert.equal(result.rows[0].mismatch, true);
  assert.equal(result.rows[0].matched, false);
  assert.match(invoice.render(db.orders[0]), /Recorded breakdown mismatch/);
});

test('legacy subtotal mismatch warns while HSN supplies the GST rate', function () {
  const order = {
    items: [{ id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
    coupon: '',
    subtotal: 120,
    discount: 0,
    total: 125
  };
  const html = invoice.render(order);

  assert.match(html, /Calculated line subtotal is &#8377;100\.00/);
  assert.match(html, /Recorded billing data unavailable/);
});

test('legacy invoice marks an unexplained no-coupon discount unverified', function () {
  const order = {
    items: [{ id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
    coupon: '',
    subtotal: 100,
    discount: 110,
    tax: 0,
    total: 0
  };
  const html = invoice.render(order);

  assert.match(html, /Historical figures need verification/);
  assert.match(html, /recorded discount is missing or invalid/);
});

test('coupon discounts above the subtotal remain recorded and are not treated as valid snapshots', function () {
  const order = {
    items: [{ name: 'Rice', hsn: '1006', gstRate: 0.05, price: 100, qty: 1 }],
    coupon: 'SAVE10', subtotal: 100, discount: 110, tax: 0, total: 0
  };
  const figures = invoice.computeInvoiceFigures(order);
  const html = invoice.render(order);
  assert.equal(figures.verified, false);
  assert.equal(figures.discount, 110);
  assert.match(html, /recorded discount is missing or invalid/);
  assert.match(html, /-₹110\.00/);
});

test('invoice warns about GST discrepancies even when the billed total matches', function () {
  const order = {
    items: [{ id: 8, name: 'Tea', hsn: '0902', gstRate: 0.18, price: 100, qty: 1 }],
    coupon: '',
    subtotal: 100,
    discount: 0,
    tax: 6,
    total: 118
  };
  const html = invoice.render(order);

  assert.match(html, /Calculated GST is &#8377;18\.00, while recorded GST is &#8377;6\.00/);
});

test('GST reconciliation leaves unexplained discounts unverified and reports stored arithmetic', function () {
  const db = {
    orders: [{
      id: 47,
      items: [{ id: 1, name: 'Rice', hsn: '1006', gstRate: 0.05, price: 100, qty: 1 }],
      coupon: '',
      subtotal: 100,
      discount: 110,
      tax: 0,
      total: 0
    }]
  };
  const result = reports.getGstReconciliation(db);
  const html = invoice.render(db.orders[0]);

  assert.equal(result.mismatchCount, 1);
  assert.equal(result.rows[0].mismatch, true);
  assert.equal(result.rows[0].discountDelta, null);
  assert.equal(result.rows[0].verified, false);
  assert.equal(result.rows[0].arithmeticDelta, -10);
  assert.match(html, /Summary uses recorded billing figures/);
});

test('GST reconciliation reports no mismatch when invoice figures match stored billed totals', function () {
  const items = [{ id: 1, name: 'Rice', sku: 'RICE-1', hsn: '1006', price: 100, qty: 1 }];
  const billed = pricing.computeTotals(items, '');
  const db = {
    orders: [{
      id: 42,
      date: '01/04/2022',
      customer: 'In-memory customer',
      status: 'completed',
      items: items,
      coupon: '',
      subtotal: billed.subtotal,
      discount: billed.discount,
      tax: billed.tax,
      total: billed.total
    }]
  };

  const result = reports.getGstReconciliation(db);

  assert.equal(result.totalChecked, 1);
  assert.equal(result.mismatchCount, 0);
  assert.equal(result.unverifiedCount, 1);
  assert.equal(result.estimateMatchCount, 1);
  assert.equal(result.totalDelta, 0);
  assert.equal(result.rows[0].ledgerTotal, 105);
  assert.equal(result.rows[0].invoiceTotal, 105);
  assert.equal(result.rows[0].delta, 0);
  assert.equal(result.rows[0].matched, false);
  assert.equal(result.rows[0].verified, false);
  assert.equal(result.rows[0].estimated, true);
  assert.equal(result.rows[0].estimateMatched, true);
  assert.equal(result.rows[0].mismatch, false);
});

test('CURRENT BEHAVIOUR: blank legacy GST is unavailable instead of being reported as zero', function () {
  const db = {
    orders: [{
      id: 43, date: '02/04/2022', customer: 'In-memory customer', status: 'completed',
      items: [{ id: 1, name: 'Rice', sku: 'RICE-1', hsn: '1006', price: 100, qty: 1 }],
      coupon: '', subtotal: 100, discount: 0, tax: '', total: 105
    }]
  };

  const result = reports.getGstReconciliation(db);
  assert.equal(result.rows[0].ledgerTax, null);
  assert.equal(result.rows[0].ledgerTotal, 105);
  assert.equal(result.rows[0].mismatch, false);
  assert.equal(result.unverifiedCount, 1);
});

test('orders with missing saved line prices cannot be independently verified', function () {
  const db = { orders: [{
    id: 44, status: 'completed', items: [{ name: 'Rice', price: null, qty: 1, gstRate: 0.05 }],
    coupon: '', subtotal: 0, discount: 0, tax: 0, total: 0
  }] };
  const result = reports.getGstReconciliation(db);
  assert.equal(result.rows[0].verified, false);
  assert.equal(result.rows[0].matched, false);
  assert.equal(result.unverifiedCount, 1);
});

test('invoice leaves subtotal unavailable when a saved line price is missing', function () {
  const figures = invoice.computeInvoiceFigures({
    items: [{ name: 'Rice', price: null, qty: 1 }], subtotal: null, discount: 0, tax: 5, total: 105
  });
  assert.equal(figures.subtotal, null);
  assert.equal(figures.subtotalDelta, null);
});

test('invalid historical line amounts do not create discount deltas or zero line gross', function () {
  const order = {
    items: [{ name: 'Rice', price: null, qty: 1, gstRate: 0.05 }],
    coupon: 'SAVE10', subtotal: 100, discount: 10, tax: 4.5, total: 94.5
  };
  const figures = invoice.computeInvoiceFigures(order);
  const result = reports.getGstReconciliation({ orders: [order] });
  const html = invoice.render(order);
  assert.equal(figures.discountDelta, null);
  assert.equal(figures.rows[0].line, null);
  assert.match(html, /prices or quantities are missing or invalid/);
  assert.equal(result.rows[0].discountDelta, null);
  assert.equal(result.rows[0].mismatch, false);
  assert.match(html, /<td class="r"><strong>₹-<\/strong><\/td>/);
});

test('invoice does not compare blank saved GST or total as zero', function () {
  const html = invoice.render({
    items: [{ name: 'Rice', price: 100, qty: 1, gstRate: 0.05 }],
    coupon: '', subtotal: 100, discount: 0, tax: '', total: ''
  });
  assert.match(html, /Recorded billing data unavailable/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
  assert.doesNotMatch(html, /Recorded breakdown mismatch/);
});

test('orders with an unexplained discount and no coupon cannot be independently verified', function () {
  const db = { orders: [{
    id: 45, status: 'completed', items: [{ name: 'Rice', price: 100, qty: 1, gstRate: 0.05 }],
    coupon: '', subtotal: 100, discount: 10, tax: 4.5, total: 94.5
  }] };
  const result = reports.getGstReconciliation(db);
  assert.equal(result.rows[0].verified, false);
  assert.equal(result.rows[0].matched, false);
  assert.equal(result.unverifiedCount, 1);
});

test('legacy HSN-based mismatches are reported as estimates, not verified variance', function () {
  const result = reports.getGstReconciliation({ orders: [{
    id: 46, status: 'completed', items: [{ name: 'Rice', price: 100, qty: 1 }],
    coupon: '', subtotal: 100, discount: 0, tax: 5, total: 110
  }] });
  assert.equal(result.mismatchCount, 1);
  assert.equal(result.unverifiedCount, 1);
  assert.equal(result.rows[0].delta, 8);
  assert.equal(result.rows[0].estimated, true);
  assert.equal(result.totalDelta, null);
});
