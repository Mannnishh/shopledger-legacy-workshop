var inventory = require('./inventory');
var ledger = require('./ledger');
var invoice = require('./invoice');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

function isFiniteNumber(n) {
  return typeof n === 'number' && isFinite(n);
}

exports.getDashboardSummary = function (db) {
  var orders = db.orders || [];
  var activeOrders = orders.filter(function (o) {
    return (o.status || 'completed') !== 'cancelled';
  });

  var grossRevenue = 0;
  var totalTaxCollected = 0;
  var totalDiscountGiven = 0;
  var pendingCount = 0;
  var cancelledCount = 0;

  for (var i = 0; i < orders.length; i++) {
    var o = orders[i];
    if (o.status === 'cancelled') {
      cancelledCount++;
      continue;
    }
    if (o.status === 'pending') {
      pendingCount++;
    }
    grossRevenue += Number(o.total || 0);
    totalTaxCollected += Number(o.tax || 0);
    totalDiscountGiven += Number(o.discount || 0);
  }

  var customers = ledger.listCustomers(db);
  var totalKhataReceivable = 0;
  for (var j = 0; j < customers.length; j++) {
    totalKhataReceivable += Number(customers[j].balance || 0);
  }

  var invSummary = inventory.summarize(db.products || []);
  var recon = exports.getGstReconciliation(db);

  return {
    grossRevenue: round2(grossRevenue),
    totalTaxCollected: round2(totalTaxCollected),
    totalDiscountGiven: round2(totalDiscountGiven),
    totalOrders: orders.length,
    activeOrdersCount: activeOrders.length,
    pendingCount: pendingCount,
    cancelledCount: cancelledCount,
    totalKhataReceivable: round2(totalKhataReceivable),
    inventory: invSummary,
    reconciliationMismatchCount: recon.mismatchCount,
    reconciliationUnverifiedCount: recon.unverifiedCount,
    reconciliationEstimateMatchCount: recon.estimateMatchCount,
    reconciliationTotalDelta: recon.totalDelta
  };
};

// Compares stored Order Ledger figures (pricing.js) against Accountant Invoice figures (invoice.js)
exports.getGstReconciliation = function (db) {
  var orders = db.orders || [];
  var rows = [];
  var mismatchCount = 0;
  var unverifiedCount = 0;
  var estimateMatchCount = 0;
  var totalDelta = 0;
  var verifiedMismatchCount = 0;

  for (var i = 0; i < orders.length; i++) {
    var o = orders[i];
    if (o.status === 'cancelled') continue;

    var inv = invoice.computeInvoiceFigures(o);
    var comparable = inv.verified || inv.estimated;
    var billedDelta = !comparable || !isFiniteNumber(inv.total) || !isFiniteNumber(o.total)
      ? null
      : round2(inv.total - Number(o.total));
    var taxDelta = !comparable || !isFiniteNumber(inv.tax) || !isFiniteNumber(o.tax)
      ? null
      : round2(inv.tax - Number(o.tax));
    var reconciled = inv.verified && isFiniteNumber(inv.total) && isFiniteNumber(o.total) &&
      isFiniteNumber(inv.tax) && isFiniteNumber(o.tax) && isFiniteNumber(o.subtotal) &&
      inv.subtotalDelta != null && inv.discountDelta != null;
    var matched = reconciled && Math.abs(billedDelta) < 0.01 && Math.abs(taxDelta) < 0.01 &&
      Math.abs(inv.subtotalDelta) < 0.01 && Math.abs(inv.discountDelta) < 0.01;
    var estimateMatched = inv.estimated && billedDelta != null && taxDelta != null &&
      isFiniteNumber(o.subtotal) && inv.subtotalDelta != null && inv.discountDelta != null &&
      Math.abs(billedDelta) < 0.01 && Math.abs(taxDelta) < 0.01 &&
      Math.abs(inv.subtotalDelta) < 0.01 && Math.abs(inv.discountDelta) < 0.01;
    var arithmeticMismatch = !inv.verified && inv.arithmeticDelta != null && Math.abs(inv.arithmeticDelta) >= 0.01;
    var subtotalMismatch = inv.subtotalDelta != null && Math.abs(inv.subtotalDelta) >= 0.01;
    var discountMismatch = inv.discountDelta != null && Math.abs(inv.discountDelta) >= 0.01;
    var mismatch = (billedDelta != null && Math.abs(billedDelta) >= 0.01) ||
      (taxDelta != null && Math.abs(taxDelta) >= 0.01) || arithmeticMismatch || subtotalMismatch || discountMismatch;
    var delta = billedDelta;

    if (mismatch) {
      mismatchCount++;
      if (reconciled && delta != null) {
        totalDelta = round2(totalDelta + Math.abs(delta));
        verifiedMismatchCount++;
      }
    }
    if (estimateMatched) estimateMatchCount++;
    if (!reconciled) {
      unverifiedCount++;
    }

    rows.push({
      orderId: o.id,
      date: o.date,
      customer: o.customer || 'Walk-in',
      coupon: o.coupon || '',
      ledgerSubtotal: isFiniteNumber(o.subtotal) ? round2(o.subtotal) : null,
      ledgerDiscount: isFiniteNumber(o.discount) ? round2(o.discount) : null,
      ledgerTax: isFiniteNumber(o.tax) ? round2(o.tax) : null,
      ledgerTotal: isFiniteNumber(o.total) ? round2(o.total) : null,
      invoiceDiscount: inv.discount,
      invoiceTax: inv.tax,
      invoiceTotal: inv.total,
      delta: delta,
      subtotalDelta: inv.subtotalDelta,
      arithmeticDelta: inv.arithmeticDelta,
      discountDelta: inv.discountDelta,
      matched: matched,
      reconciled: reconciled,
      verified: inv.verified,
      estimated: inv.estimated,
      estimateMatched: estimateMatched,
      mismatch: mismatch
    });
  }

  return {
    totalChecked: rows.length,
    mismatchCount: mismatchCount,
    unverifiedCount: unverifiedCount,
    estimateMatchCount: estimateMatchCount,
    totalDelta: mismatchCount > 0 && verifiedMismatchCount === 0 ? null : totalDelta,
    rows: rows
  };
};
