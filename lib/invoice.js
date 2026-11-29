var config = require('../config');
var pricing = require('./pricing');
var tax = require('./tax');

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

function formatNumber(n) {
  return isFiniteNumber(n) ? Number(n).toFixed(2) : '-';
}

function isFiniteNumber(n) {
  return typeof n === 'number' && isFinite(n);
}

// added for the accountant, 2021-11 (Neha)
exports.computeInvoiceFigures = function (order) {
  var items = order.items || [];
  var lineItemsAvailable = items.length > 0;
  var hasRateSnapshots = lineItemsAvailable && items.every(function (item) {
    return isFiniteNumber(item.gstRate);
  });
  var hasLineAmounts = lineItemsAvailable && items.every(function (item) {
    return isFiniteNumber(item.price) && item.price >= 0 && isFiniteNumber(item.qty) && item.qty > 0;
  });
  var hasStoredDiscount = isFiniteNumber(order.discount) && order.discount >= 0;
  var couponForCalculation = order.coupon && hasStoredDiscount ? order.coupon : '';
  var discountForCalculation = hasStoredDiscount ? order.discount : undefined;
  var calculated = pricing.computeTotals(items, couponForCalculation, discountForCalculation);
  var hasDiscountSnapshot = order.coupon
    ? hasStoredDiscount && hasLineAmounts && order.discount <= calculated.subtotal
    : (order.discount == null || order.discount === 0);
  // Older orders did not save gstRate per line. Resolve their HSN through the
  // same current tax lookup used by checkout; new orders keep the saved rate.
  var canRecompute = lineItemsAvailable && hasLineAmounts && hasDiscountSnapshot;
  var hasIndependentRates = canRecompute && hasRateSnapshots;
  var totals = calculated;
  var discountDelta = !hasLineAmounts
    ? null
    : (!hasDiscountSnapshot
      ? null
      : (hasStoredDiscount
      ? round2(calculated.discount - order.discount)
      : 0));
  var subtotalDelta = !hasLineAmounts || order.subtotal == null
    ? null
    : (isFiniteNumber(order.subtotal) ? round2(calculated.subtotal - order.subtotal) : null);
  var arithmeticDelta = isFiniteNumber(order.subtotal) && isFiniteNumber(order.discount) &&
    isFiniteNumber(order.tax) && isFiniteNumber(order.total)
    ? round2(order.subtotal - order.discount + order.tax - order.total)
    : null;

  if (!canRecompute) {
    var subtotal = order.subtotal == null
      ? (hasLineAmounts ? calculated.subtotal : null)
      : (isFiniteNumber(order.subtotal) ? round2(order.subtotal) : null);
    var discount = hasStoredDiscount
      ? round2(order.discount)
      : (order.discount == null && !order.coupon ? 0 : null);
    var taxAmount = isFiniteNumber(order.tax) ? round2(order.tax) : null;
    var recordedTotal = isFiniteNumber(order.total) ? round2(order.total) : null;
    var split = taxAmount == null ? { cgst: null, sgst: null } : tax.splitCgstSgst(taxAmount);
    if (arithmeticDelta == null && subtotal != null && discount != null && taxAmount != null && recordedTotal != null) {
      arithmeticDelta = round2(subtotal - discount + taxAmount - recordedTotal);
    }

    totals = {
      subtotal: subtotal,
      discount: discount,
      tax: taxAmount,
      cgst: split.cgst,
      sgst: split.sgst,
      total: recordedTotal,
      lines: items.map(function (item) {
        var hasRate = isFiniteNumber(item.gstRate);
        var rate = hasRate && item.gstRate > 1 ? item.gstRate / 100 : item.gstRate;
        var hasAmount = isFiniteNumber(item.price) && item.price >= 0 && isFiniteNumber(item.qty) && item.qty > 0;
        return {
          gross: hasAmount ? round2(item.price * item.qty) : null,
          gstPercent: hasRate ? Math.round(rate * 100) : null,
          tax: null
        };
      })
    };
  }

  var lineRows = totals.lines.map(function (line, index) {
    var item = items[index];
    return {
      name: item.name,
      sku: item.sku || '-',
      hsn: item.hsn || '-',
      qty: item.qty,
      price: item.price,
      gstPercent: line.gstPercent,
      line: line.gross,
      lineTax: line.tax
    };
  });

  return {
    subtotal: totals.subtotal,
    discount: totals.discount,
    calculatedDiscount: calculated.discount,
    tax: totals.tax,
    cgst: totals.cgst,
    sgst: totals.sgst,
    total: totals.total,
    verified: hasIndependentRates,
    estimated: canRecompute && !hasRateSnapshots,
    lineItemsAvailable: lineItemsAvailable,
    rateSnapshotAvailable: hasRateSnapshots,
    discountAvailable: hasDiscountSnapshot,
    discountDelta: discountDelta,
    subtotalDelta: subtotalDelta,
    arithmeticDelta: arithmeticDelta,
    inconsistent: (discountDelta != null && Math.abs(discountDelta) >= 0.01) ||
      (subtotalDelta != null && Math.abs(subtotalDelta) >= 0.01) ||
      (arithmeticDelta != null && Math.abs(arithmeticDelta) >= 0.01),
    consistencyDelta: arithmeticDelta != null && Math.abs(arithmeticDelta) >= 0.01
      ? arithmeticDelta
      : (subtotalDelta == null ? 0 : subtotalDelta),
    rows: lineRows
  };
};

exports.render = function (order) {
  var calc = exports.computeInvoiceFigures(order);
  var printedSubtotal = calc.estimated ? (isFiniteNumber(order.subtotal) ? round2(order.subtotal) : null) : calc.subtotal;
  var printedTax = calc.estimated ? (isFiniteNumber(order.tax) ? round2(order.tax) : null) : calc.tax;
  var printedTotal = calc.estimated ? (isFiniteNumber(order.total) ? round2(order.total) : null) : calc.total;
  var rowsHtml = '';

  calc.rows.forEach(function (r, idx) {
    rowsHtml += '<tr>' +
      '<td>' + (idx + 1) + '</td>' +
      '<td><strong>' + esc(r.name) + '</strong><div style="font-size:11px;color:#64748b">SKU: ' + esc(r.sku) + '</div></td>' +
      '<td>' + esc(r.hsn) + '</td>' +
      '<td class="r">' + r.qty + '</td>' +
      '<td class="r">₹' + formatNumber(r.price) + '</td>' +
      '<td class="r">' + (r.gstPercent == null ? '-' : r.gstPercent + '%') + '</td>' +
      '<td class="r">' + (r.lineTax == null ? '-' : '&#8377;' + r.lineTax.toFixed(2)) + '</td>' +
      '<td class="r"><strong>₹' + formatNumber(r.line) + '</strong></td>' +
      '</tr>';
  });

  var canCompare = calc.verified || calc.estimated;
  var ledgerDiff = canCompare
    ? (!isFiniteNumber(order.total) ? null : round2(calc.total - order.total))
    : calc.consistencyDelta;
  var mismatchBanner = '';
  var calculationNote = '';
  var verificationNote = '';
  if (canCompare && ledgerDiff != null && Math.abs(ledgerDiff) >= 0.01) {
    mismatchBanner = '<div class="warn-box">' +
      '<strong>Accountant Reconciliation Notice:</strong> ' + (calc.estimated ? 'Current HSN-rate estimate' : 'Invoice computed total') + ' (₹' + formatNumber(calc.total) + ') ' +
      'differs from Order Ledger recorded total (₹' + Number(order.total).toFixed(2) + ') by ' +
      (ledgerDiff > 0 ? '+₹' : '-₹') + Math.abs(ledgerDiff).toFixed(2) + '.' +
      '</div>';
  }
  if (canCompare) {
    var breakdownIssues = '';
    if (calc.subtotalDelta != null && Math.abs(calc.subtotalDelta) >= 0.01) {
      var calculatedSubtotal = canCompare ? calc.subtotal : calc.subtotal + calc.subtotalDelta;
      breakdownIssues += 'Calculated line subtotal is &#8377;' + formatNumber(calculatedSubtotal) +
        ', while recorded subtotal is &#8377;' + formatNumber(order.subtotal) + '. ';
    }
    if (calc.discountDelta != null && Math.abs(calc.discountDelta) >= 0.01) {
      breakdownIssues += 'Calculated discount is &#8377;' + formatNumber(calc.calculatedDiscount) +
        ', while recorded discount is &#8377;' + formatNumber(order.discount) + '. ';
    }
    var taxDelta = !isFiniteNumber(order.tax) ? null : round2(calc.tax - order.tax);
    if (taxDelta != null && Math.abs(taxDelta) >= 0.01) {
      breakdownIssues += 'Calculated GST is &#8377;' + formatNumber(calc.tax) +
        ', while recorded GST is &#8377;' + formatNumber(order.tax) + '.';
    }
    if (breakdownIssues) {
      calculationNote = '<div class="warn-box"><strong>Recorded breakdown mismatch:</strong> ' + breakdownIssues + '</div>';
    }
  }
  if (!canCompare && calc.inconsistent) {
    var mismatchDetails = '';
    if (Math.abs(calc.subtotalDelta) >= 0.01) {
      var lineSubtotal = calc.verified ? calc.subtotal : calc.subtotal + calc.subtotalDelta;
      mismatchDetails += 'Line items total &#8377;' + lineSubtotal.toFixed(2) +
        ', but the recorded subtotal is &#8377;' + formatNumber(calc.subtotal) + '. ';
    }
    if (calc.discountDelta != null && Math.abs(calc.discountDelta) >= 0.01) {
      mismatchDetails += 'Calculated discount is &#8377;' + formatNumber(calc.calculatedDiscount) +
        ', while recorded discount is &#8377;' + formatNumber(order.discount) + '. ';
    }
    if (Math.abs(calc.arithmeticDelta) >= 0.01) {
      var componentTotal = round2(calc.subtotal - calc.discount + calc.tax);
      mismatchDetails += 'Subtotal minus discount plus GST is &#8377;' + componentTotal.toFixed(2) +
        ', but the stored order total is &#8377;' + formatNumber(calc.total) + '.';
    }
    mismatchBanner = '<div class="warn-box"><strong>Recorded order mismatch:</strong> ' + mismatchDetails + '</div>';
  }
  if (!calc.verified) {
    var unavailableDetails = [];
    if (!calc.lineItemsAvailable) unavailableDetails.push('Order line items were not saved.');
    else if (!calc.rateSnapshotAvailable) unavailableDetails.push('Line-level GST rates were not saved with this order.');
    if (calc.lineItemsAvailable && calc.rows.some(function (row) { return row.line == null; })) {
      unavailableDetails.push('One or more line item prices or quantities are missing or invalid.');
    }
    if (!calc.discountAvailable) unavailableDetails.push('The recorded discount is missing or invalid.');
    if (calc.tax == null) unavailableDetails.push('The recorded GST amount is missing.');
    verificationNote = '<div class="warn-box">' +
      '<strong>Historical figures need verification:</strong> ' + unavailableDetails.join(' ') +
      (calc.estimated ? ' GST is estimated using the current HSN rates.' : (calc.tax == null ? '' : ' Summary uses recorded billing figures.')) +
      '</div>';
  }
  if (canCompare && (!isFiniteNumber(order.subtotal) || !isFiniteNumber(order.tax) || !isFiniteNumber(order.total))) {
    var rateDisclosure = calc.estimated
      ? 'GST is estimated using current HSN rates because historical line rates were not saved. '
      : 'Invoice figures use the saved line GST rates, ';
    verificationNote = '<div class="warn-box">' +
      '<strong>Recorded billing data unavailable:</strong> ' + rateDisclosure + 'but one or more recorded ledger ' +
      'subtotal, tax, or total amounts are missing or invalid.' +
      '</div>';
  }
  if (calc.estimated && calc.arithmeticDelta != null && Math.abs(calc.arithmeticDelta) >= 0.01) {
    verificationNote += '<div class="warn-box"><strong>Recorded billing arithmetic mismatch:</strong> Saved subtotal minus discount plus GST differs from the saved order total by ' +
      (calc.arithmeticDelta > 0 ? '+' : '-') + '₹' + Math.abs(calc.arithmeticDelta).toFixed(2) + '.</div>';
  }

  return '<!doctype html><html><head><meta charset="utf-8">' +
    '<title>Tax Invoice #' + order.id + ' - ' + esc(config.shop.name) + '</title>' +
    '<style>' +
    'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:#f1f5f9;color:#0f172a;margin:0;padding:32px 16px}' +
    '.sheet{max-width:780px;margin:0 auto;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:32px;box-shadow:0 4px 12px rgba(15,23,42,0.06)}' +
    '.hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:18px;margin-bottom:20px}' +
    '.shop-title{font-size:22px;font-weight:700;margin:0 0 4px 0;color:#0f172a}' +
    '.meta{font-size:13px;color:#475569;line-height:1.5}' +
    '.badge{display:inline-block;padding:4px 10px;border-radius:4px;font-size:11px;font-weight:700;text-transform:uppercase;background:#e2e8f0;color:#1e293b}' +
    '.info-grid{display:flex;justify-content:space-between;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:14px 18px;margin-bottom:20px;font-size:13px}' +
    'table{width:100%;border-collapse:collapse;font-size:13px;margin-bottom:20px}' +
    'th{background:#f1f5f9;color:#334155;font-weight:600;text-transform:uppercase;font-size:11px;letter-spacing:0.03em;padding:10px 8px;border-bottom:2px solid #cbd5e1;text-align:left}' +
    'td{padding:10px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top}' +
    '.r{text-align:right}' +
    '.totals-wrap{display:flex;justify-content:flex-end}' +
    '.totals-table{width:320px;font-size:13px}' +
    '.totals-table td{padding:6px 8px;border-bottom:1px solid #f1f5f9}' +
    '.totals-table tr.grand td{font-size:16px;font-weight:700;border-top:2px solid #0f172a;border-bottom:none;padding-top:10px}' +
    '.warn-box{margin-top:20px;padding:12px 16px;background:#fef2f2;border:1px solid #fecaca;border-left:4px solid #dc2626;color:#991b1b;font-size:13px;border-radius:4px}' +
    '.actions{margin-top:24px;padding-top:16px;border-top:1px dashed #cbd5e1;display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#64748b}' +
    '.btn-print{background:#0f172a;color:#fff;border:none;padding:8px 16px;border-radius:5px;cursor:pointer;font-size:13px;font-weight:600}' +
    '@media print{body{background:#fff;padding:0}.sheet{border:none;box-shadow:none;padding:0}.btn-print{display:none}}' +
    '</style></head><body>' +
    '<div class="sheet">' +
    '<div class="hdr">' +
    '<div><h1 class="shop-title">' + esc(config.shop.name) + '</h1>' +
    '<div class="meta">' + esc(config.shop.address) + '<br>Phone: ' + esc(config.shop.phone) + '<br><strong>GSTIN: ' + esc(config.shop.gstin) + '</strong> &middot; State: ' + esc(config.shop.stateCode) + '</div></div>' +
    '<div style="text-align:right"><span class="badge">Tax Invoice</span>' +
    '<h2 style="margin:8px 0 2px 0;font-size:18px">INV-' + order.id + '</h2>' +
    '<div class="meta">Date: ' + esc(order.date) + '<br>Status: ' + esc((order.status || 'completed').toUpperCase()) + '</div></div>' +
    '</div>' +
    '<div class="info-grid">' +
    '<div><strong>Billed To:</strong><br>' + esc(order.customer || 'Walk-in Customer') + '</div>' +
    '<div><strong>Payment Mode:</strong><br>' + esc((order.paymentMode || 'cash').toUpperCase()) + '</div>' +
    '<div><strong>Promo Applied:</strong><br>' + (order.coupon ? esc(order.coupon) : 'None') + '</div>' +
    '</div>' +
    '<table><thead><tr><th>#</th><th>Item Description</th><th>HSN</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">GST %</th><th class="r">GST Amt</th><th class="r">Line Gross</th></tr></thead>' +
    '<tbody>' + rowsHtml + '</tbody></table>' +
    '<div class="totals-wrap"><table class="totals-table">' +
    '<tr><td>Gross Subtotal</td><td class="r">₹' + formatNumber(printedSubtotal) + '</td></tr>' +
    '<tr><td>CGST + SGST (Total GST)</td><td class="r">₹' + formatNumber(printedTax) + '</td></tr>' +
    (calc.discount ? '<tr><td>Coupon Discount (' + esc(order.coupon) + ')</td><td class="r" style="color:#16a34a">-₹' + formatNumber(calc.discount) + '</td></tr>' : '') +
    '<tr class="grand"><td>Invoice Total</td><td class="r">₹' + formatNumber(printedTotal) + '</td></tr>' +
    '</table></div>' +
    mismatchBanner + calculationNote + verificationNote +
    '<div class="actions">' +
    '<span>Computer generated tax invoice &middot; Subject to Pune Jurisdiction</span>' +
    '<button class="btn-print" onclick="window.print()">Print Invoice</button>' +
    '</div>' +
    '</div></body></html>';
};
