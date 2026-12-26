import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { amountInWordsINR } from './billingMath';
import { formatDate, formatNumber } from './format';
import {
  buildInvoicePdfFilename,
  buildUpiPaymentUri,
  formatPdfINR,
  generateUpiQrDataUrl,
  hexToRgb,
  resolveBusinessIdentity,
  resolveEffectiveDocumentTitle,
} from './invoiceTemplates';
import type {
  BusinessProfile,
  DocumentType,
  Invoice,
  InvoiceTemplateSettings,
  PrintCopyLabel,
  PrintPaperSize,
  PurchaseInvoice,
  Shop,
} from '@/src/types/erp';
import type { StatementResult } from './khataMath';

function createPdfDoc(paperSize: PrintPaperSize, estimatedThermalHeightMm = 220): jsPDF {
  if (paperSize === 'thermal_80') {
    return new jsPDF({ orientation: 'portrait', unit: 'mm', format: [80, Math.max(120, estimatedThermalHeightMm)] });
  }
  if (paperSize === 'thermal_58') {
    return new jsPDF({ orientation: 'portrait', unit: 'mm', format: [58, Math.max(120, estimatedThermalHeightMm)] });
  }
  if (paperSize === 'a5') {
    return new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });
  }
  return new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
}

function addPageNumbers(doc: jsPDF, footerNote: string): void {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(footerNote, 12, pageHeight - 7);
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - 12, pageHeight - 7, { align: 'right' });
  }
}

function tryAddImage(doc: jsPDF, dataUrl: string, x: number, y: number, w: number, h: number): boolean {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return false;
  try {
    const fmt = dataUrl.includes('image/png') ? 'PNG' : 'JPEG';
    doc.addImage(dataUrl, fmt, x, y, w, h, undefined, 'FAST');
    return true;
  } catch {
    return false;
  }
}

function baseFontScale(fontSize: InvoiceTemplateSettings['fontSize']): number {
  if (fontSize === 'sm') return 0.92;
  if (fontSize === 'lg') return 1.08;
  return 1;
}

export async function generateInvoicePdf(params: {
  invoice: Invoice;
  businessProfile: BusinessProfile | null;
  shop?: Shop;
  settings: InvoiceTemplateSettings;
  documentType?: DocumentType;
  paperSize?: PrintPaperSize;
  copyLabel?: PrintCopyLabel;
}): Promise<{ blobUrl: string; filename: string }> {
  const { invoice, businessProfile, shop, settings } = params;
  const effectivePaper = params.paperSize || settings.paperSize || 'a4';
  const effectiveDocType: DocumentType =
    params.documentType || (invoice.mode === 'gst' ? 'tax_invoice' : 'non_gst_invoice');
  const title = resolveEffectiveDocumentTitle(effectiveDocType, settings);
  const identity = resolveBusinessIdentity(businessProfile, settings, shop);
  const filename = buildInvoicePdfFilename(invoice.invoiceNumber);
  const [r, g, b] = hexToRgb(settings.headerColor);
  const scale = baseFontScale(settings.fontSize);

  const isThermal = effectivePaper === 'thermal_80' || effectivePaper === 'thermal_58';
  const upiUri =
    settings.showUpiQr && settings.upiId.trim()
      ? buildUpiPaymentUri({
          upiId: settings.upiId,
          payeeName: settings.upiPayeeName || identity.name,
          amount: invoice.balanceDue > 0 ? invoice.balanceDue : invoice.totals.grandTotal,
          note: invoice.invoiceNumber,
        })
      : null;
  const qrDataUrl = upiUri ? await generateUpiQrDataUrl(upiUri, 180) : null;

  if (isThermal) {
    const estHeight = 140 + invoice.items.length * 12 + (qrDataUrl ? 34 : 0);
    const doc = createPdfDoc(effectivePaper, estHeight);
    const pw = doc.internal.pageSize.getWidth();
    const pad = 4;
    let y = 7;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(effectivePaper === 'thermal_58' ? 8.5 : 10);
    doc.setTextColor(15, 23, 42);
    doc.text(identity.name, pw / 2, y, { align: 'center', maxWidth: pw - pad * 2 });
    y += 4.5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(effectivePaper === 'thermal_58' ? 6.5 : 7);
    if (identity.address) {
      const addrLines = doc.splitTextToSize(identity.address, pw - pad * 2) as string[];
      doc.text(addrLines, pw / 2, y, { align: 'center' });
      y += addrLines.length * 3;
    }
    if (identity.phone) {
      doc.text(`Ph: ${identity.phone}`, pw / 2, y, { align: 'center' });
      y += 3;
    }
    if (invoice.mode === 'gst' && identity.gstin) {
      doc.text(`GSTIN: ${identity.gstin}`, pw / 2, y, { align: 'center' });
      y += 3.5;
    }

    doc.setDrawColor(148, 163, 184);
    doc.setLineDashPattern([1, 1], 0);
    doc.line(pad, y, pw - pad, y);
    y += 3.5;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(title, pw / 2, y, { align: 'center' });
    y += 3.5;
    if (params.copyLabel) {
      doc.setFontSize(6);
      doc.setFont('helvetica', 'normal');
      doc.text(params.copyLabel, pw / 2, y, { align: 'center' });
      y += 3;
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.text(`No: ${invoice.invoiceNumber}`, pad, y);
    y += 3;
    doc.text(`Date: ${invoice.invoiceDate}`, pad, y);
    y += 3;
    doc.text(`Cust: ${invoice.customerName}`, pad, y, { maxWidth: pw - pad * 2 });
    y += 3.5;
    doc.line(pad, y, pw - pad, y);
    y += 3;

    for (const item of invoice.items) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      const nameLines = doc.splitTextToSize(item.productName, pw - pad * 2 - 2) as string[];
      doc.text(nameLines, pad, y);
      y += nameLines.length * 2.8;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.4);
      doc.text(
        `${formatNumber(item.quantity)} ${item.selectedUnit} x ${item.unitPrice.toFixed(2)}`,
        pad,
        y
      );
      doc.text(formatPdfINR(item.lineTotal), pw - pad, y, { align: 'right' });
      y += 3.6;
    }

    doc.line(pad, y, pw - pad, y);
    y += 3.5;
    doc.setFontSize(7);
    const kv = (k: string, v: string, bold = false) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.text(k, pad, y);
      doc.text(v, pw - pad, y, { align: 'right' });
      y += bold ? 4.2 : 3.2;
    };
    kv('Taxable', formatPdfINR(invoice.totals.taxableSubtotal));
    if (invoice.totals.totalDiscount > 0) kv('Discount', `-${formatPdfINR(invoice.totals.totalDiscount)}`);
    if (invoice.mode === 'gst') {
      if (invoice.totals.isInterState) kv('IGST', formatPdfINR(invoice.totals.igstTotal));
      else {
        kv('CGST', formatPdfINR(invoice.totals.cgstTotal));
        kv('SGST', formatPdfINR(invoice.totals.sgstTotal));
      }
    }
    if (invoice.totals.roundOff !== 0) kv('Round-off', formatPdfINR(invoice.totals.roundOff));
    kv('GRAND TOTAL', formatPdfINR(invoice.totals.grandTotal), true);
    kv('Paid', formatPdfINR(invoice.amountPaid));
    kv('Balance Due', formatPdfINR(invoice.balanceDue), true);

    if (qrDataUrl) {
      y += 2;
      const qrSize = effectivePaper === 'thermal_58' ? 20 : 24;
      tryAddImage(doc, qrDataUrl, (pw - qrSize) / 2, y, qrSize, qrSize);
      y += qrSize + 3;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6);
      doc.text(`UPI: ${settings.upiId}`, pw / 2, y, { align: 'center' });
      y += 3.5;
    }

    doc.setFontSize(6.5);
    doc.text('Thank you for your business!', pw / 2, y + 2, { align: 'center' });

    const blob = doc.output('blob');
    const blobUrl = URL.createObjectURL(blob);
    doc.save(filename);
    return { blobUrl, filename };
  }

  // A4 / A5 full multi-page invoice
  const doc = createPdfDoc(effectivePaper);
  const pw = doc.internal.pageSize.getWidth();
  const isA5 = effectivePaper === 'a5';
  const margin = isA5 ? 9 : 12;

  // Top accent bar
  doc.setFillColor(r, g, b);
  doc.rect(0, 0, pw, 4, 'F');

  let y = 12;
  let textStartX = margin;
  if (settings.logoDataUrl) {
    const logoSize = isA5 ? 14 : 18;
    if (tryAddImage(doc, settings.logoDataUrl, margin, y - 1, logoSize, logoSize)) {
      textStartX = margin + logoSize + 4;
    }
  }

  // Left: Business identity
  doc.setFont('helvetica', 'bold');
  doc.setFontSize((isA5 ? 11.5 : 14) * scale);
  doc.setTextColor(15, 23, 42);
  doc.text(identity.name, textStartX, y + 3, { maxWidth: pw * 0.56 - (textStartX - margin) });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize((isA5 ? 7 : 8) * scale);
  doc.setTextColor(71, 85, 105);
  let ly = y + 7.5;
  if (identity.address) {
    const lines = doc.splitTextToSize(identity.address, pw * 0.56 - (textStartX - margin)) as string[];
    doc.text(lines, textStartX, ly);
    ly += lines.length * 3.4;
  }
  const contactLine = [identity.phone ? `Ph: ${identity.phone}` : '', identity.email].filter(Boolean).join(' | ');
  if (contactLine) {
    doc.text(contactLine, textStartX, ly);
    ly += 3.4;
  }
  if (invoice.mode === 'gst' && identity.gstin) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`GSTIN: ${identity.gstin}${identity.pan ? ` | PAN: ${identity.pan}` : ''}`, textStartX, ly);
    ly += 3.8;
  }

  // Right: Document Title & Metadata
  doc.setFont('helvetica', 'bold');
  doc.setFontSize((isA5 ? 10 : 12.5) * scale);
  doc.setTextColor(r, g, b);
  doc.text(title, pw - margin, y + 2, { align: 'right' });

  let ry = y + 6.5;
  if (params.copyLabel) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(params.copyLabel, pw - margin, ry, { align: 'right' });
    ry += 3.6;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize((isA5 ? 8 : 9.5) * scale);
  doc.setTextColor(15, 23, 42);
  doc.text(invoice.invoiceNumber, pw - margin, ry, { align: 'right' });
  ry += 3.8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize((isA5 ? 6.8 : 7.8) * scale);
  doc.setTextColor(71, 85, 105);
  doc.text(`Date: ${formatDate(invoice.invoiceDate)}`, pw - margin, ry, { align: 'right' });
  ry += 3.4;
  doc.text(`FY: ${invoice.financialYear} | Branch: ${invoice.shopName}`, pw - margin, ry, { align: 'right' });
  ry += 3.4;
  if (invoice.status === 'cancelled') {
    doc.setTextColor(185, 28, 28);
    doc.setFont('helvetica', 'bold');
    doc.text('CANCELLED', pw - margin, ry, { align: 'right' });
    ry += 3.4;
  }

  y = Math.max(ly, ry) + 3;
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y, pw - margin, y);
  y += 4;

  // Parties box
  const halfW = (pw - margin * 2 - 4) / 2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.setTextColor(100, 116, 139);
  doc.text('BILL TO', margin, y);
  doc.text('SHIP TO & PLACE OF SUPPLY', margin + halfW + 4, y);
  y += 3.8;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize((isA5 ? 7.8 : 9) * scale);
  doc.setTextColor(15, 23, 42);
  doc.text(invoice.customerName, margin, y, { maxWidth: halfW });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize((isA5 ? 6.8 : 7.8) * scale);
  doc.setTextColor(51, 65, 85);

  const shipLines = doc.splitTextToSize(
    invoice.shippingAddress || invoice.billingAddress || 'Same as billing address',
    halfW
  ) as string[];
  doc.text(shipLines, margin + halfW + 4, y);

  let bY = y + 3.8;
  if (invoice.billingAddress) {
    const billLines = doc.splitTextToSize(invoice.billingAddress, halfW) as string[];
    doc.text(billLines, margin, bY);
    bY += billLines.length * 3.2;
  }
  if (invoice.customerPhone) {
    doc.text(`Ph: ${invoice.customerPhone}`, margin, bY);
    bY += 3.2;
  }
  if (invoice.mode === 'gst') {
    doc.text(`GSTIN: ${invoice.customerGstin || 'Unregistered'}`, margin, bY);
    bY += 3.2;
  }
  let sY = y + shipLines.length * 3.2 + 1;
  doc.text(`Place of Supply: ${invoice.placeOfSupply}`, margin + halfW + 4, sY);
  sY += 3.2;
  if (invoice.mode === 'gst') {
    doc.text(
      `Supply: ${invoice.totals.isInterState ? 'Inter-State (IGST)' : 'Intra-State (CGST + SGST)'}`,
      margin + halfW + 4,
      sY
    );
    sY += 3.2;
  }

  y = Math.max(bY, sY) + 4;

  // Dynamic Columns
  const showHsn = settings.showHsnColumn;
  const showDisc = settings.showDiscountColumn;
  const isGst = invoice.mode === 'gst' && effectiveDocType !== 'delivery_challan';

  const headRow: string[] = ['#', 'Item Description'];
  if (showHsn) headRow.push('HSN');
  headRow.push('Qty', 'Rate');
  if (showDisc) headRow.push('Disc');
  if (isGst) headRow.push('Taxable', invoice.totals.isInterState ? 'IGST' : 'CGST/SGST');
  headRow.push('Total');

  const bodyRows = invoice.items.map((item, idx) => {
    const row: (string | number)[] = [
      idx + 1,
      item.sku ? `${item.productName}\n(${item.sku})` : item.productName,
    ];
    if (showHsn) row.push(item.hsnCode || '-');
    row.push(`${formatNumber(item.quantity)} ${item.selectedUnit}`, item.unitPrice.toFixed(2));
    if (showDisc) row.push(item.discountAmount.toFixed(2));
    if (isGst) {
      row.push(
        item.taxableAmount.toFixed(2),
        invoice.totals.isInterState
          ? `${item.igstRate}%\n${item.igstAmount.toFixed(2)}`
          : `${item.gstRate}%\n${(item.cgstAmount + item.sgstAmount).toFixed(2)}`
      );
    }
    row.push(item.lineTotal.toFixed(2));
    return row;
  });

  autoTable(doc, {
    startY: y,
    head: [headRow],
    body: bodyRows,
    showHead: 'everyPage',
    margin: { left: margin, right: margin, bottom: 16 },
    theme: 'grid',
    headStyles: {
      fillColor: [r, g, b],
      textColor: [255, 255, 255],
      fontSize: (isA5 ? 6.5 : 7.5) * scale,
      fontStyle: 'bold',
    },
    bodyStyles: {
      fontSize: (isA5 ? 6.3 : 7.4) * scale,
      textColor: [15, 23, 42],
      cellPadding: isA5 ? 1.5 : 2.1,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
  });

  let afterTableY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 30;
  afterTableY += 5;

  const pageHeight = doc.internal.pageSize.getHeight();
  if (afterTableY > pageHeight - 68) {
    doc.addPage();
    afterTableY = 14;
  }

  // Totals box on right + Amount in Words / Bank / QR on left
  const summaryW = isA5 ? 58 : 74;
  const summaryX = pw - margin - summaryW;
  const leftW = summaryX - margin - 5;

  // Left: Amount in words & Bank/UPI
  let leftY = afterTableY;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.setTextColor(100, 116, 139);
  doc.text('AMOUNT IN WORDS', margin, leftY);
  leftY += 3.6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize((isA5 ? 6.8 : 7.8) * scale);
  doc.setTextColor(15, 23, 42);
  const words = amountInWordsINR(invoice.totals.grandTotal).replace('Rupees ', 'INR ');
  const wordLines = doc.splitTextToSize(words, leftW) as string[];
  doc.text(wordLines, margin, leftY);
  leftY += wordLines.length * 3.4 + 3;

  const hasBank = Boolean(settings.bankName || settings.accountNumber || settings.upiId);
  if (hasBank || qrDataUrl) {
    const qrBox = qrDataUrl ? (isA5 ? 20 : 24) : 0;
    const bankTextW = qrDataUrl ? leftW - qrBox - 3 : leftW;
    const bankStartY = leftY;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text('PAYMENT DETAILS', margin, bankStartY);
    leftY += 3.4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize((isA5 ? 6.3 : 7.2) * scale);
    doc.setTextColor(51, 65, 85);
    const bankRows = [
      settings.bankName ? `Bank: ${settings.bankName}` : '',
      settings.accountName ? `A/c Name: ${settings.accountName}` : '',
      settings.accountNumber ? `A/c No: ${settings.accountNumber}` : '',
      settings.ifscCode ? `IFSC: ${settings.ifscCode}` : '',
      settings.upiId ? `UPI ID: ${settings.upiId}` : '',
    ].filter(Boolean);
    for (const line of bankRows) {
      const wrapped = doc.splitTextToSize(line, bankTextW) as string[];
      doc.text(wrapped, margin, leftY);
      leftY += wrapped.length * 3.1;
    }
    if (qrDataUrl) {
      tryAddImage(doc, qrDataUrl, margin + bankTextW + 3, bankStartY, qrBox, qrBox);
      leftY = Math.max(leftY, bankStartY + qrBox + 2);
    }
  }

  // Right: Totals card
  let rightY = afterTableY;
  const drawTotalRow = (label: string, val: string, bold = false, color: [number, number, number] = [15, 23, 42]) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize((bold ? (isA5 ? 7.8 : 8.8) : isA5 ? 6.8 : 7.6) * scale);
    doc.setTextColor(color[0], color[1], color[2]);
    doc.text(label, summaryX + 2, rightY);
    doc.text(val, pw - margin - 2, rightY, { align: 'right' });
    rightY += bold ? 4.8 : 3.8;
  };

  drawTotalRow('Gross Subtotal', formatPdfINR(invoice.totals.grossSubtotal), false, [71, 85, 105]);
  if (invoice.totals.totalDiscount > 0) {
    drawTotalRow('Total Discount', `-${formatPdfINR(invoice.totals.totalDiscount)}`, false, [4, 120, 87]);
  }
  drawTotalRow('Taxable Value', formatPdfINR(invoice.totals.taxableSubtotal), false, [71, 85, 105]);
  if (isGst) {
    if (invoice.totals.isInterState) {
      drawTotalRow('IGST', formatPdfINR(invoice.totals.igstTotal), false, [71, 85, 105]);
    } else {
      drawTotalRow('CGST', formatPdfINR(invoice.totals.cgstTotal), false, [71, 85, 105]);
      drawTotalRow('SGST', formatPdfINR(invoice.totals.sgstTotal), false, [71, 85, 105]);
    }
  }
  if (invoice.totals.freightCharge > 0) {
    drawTotalRow('Freight', formatPdfINR(invoice.totals.freightCharge), false, [71, 85, 105]);
  }
  if (invoice.totals.packingCharge > 0) {
    drawTotalRow('Packing', formatPdfINR(invoice.totals.packingCharge), false, [71, 85, 105]);
  }
  if (invoice.totals.roundOff !== 0) {
    drawTotalRow('Round-off', formatPdfINR(invoice.totals.roundOff), false, [71, 85, 105]);
  }
  doc.setDrawColor(203, 213, 225);
  doc.line(summaryX, rightY - 1.5, pw - margin, rightY - 1.5);
  rightY += 2.2;
  drawTotalRow('Grand Total', formatPdfINR(invoice.totals.grandTotal), true, [r, g, b]);
  drawTotalRow('Amount Paid', formatPdfINR(invoice.amountPaid), false, [4, 120, 87]);
  drawTotalRow('Balance Due', formatPdfINR(invoice.balanceDue), true, [15, 23, 42]);

  doc.setDrawColor(203, 213, 225);
  doc.rect(summaryX, afterTableY - 4, summaryW, rightY - afterTableY + 2);

  // Terms & Signature
  let footY = Math.max(leftY, rightY) + 6;
  if (footY > pageHeight - 36) {
    doc.addPage();
    footY = 14;
  }

  if (settings.termsAndConditions.trim()) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(100, 116, 139);
    doc.text('TERMS & CONDITIONS', margin, footY);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.6);
    doc.setTextColor(71, 85, 105);
    const termLines = doc.splitTextToSize(settings.termsAndConditions.trim(), pw * 0.62) as string[];
    doc.text(termLines, margin, footY + 3.4);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(15, 23, 42);
  doc.text(`For ${identity.name}`, pw - margin, footY + 1, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(100, 116, 139);
  doc.text(settings.signatureLabel || 'Authorised Signatory', pw - margin, footY + 16, { align: 'right' });

  addPageNumbers(doc, 'Computer-generated document · TradeNova ERP');

  const blob = doc.output('blob');
  const blobUrl = URL.createObjectURL(blob);
  doc.save(filename);
  return { blobUrl, filename };
}

export async function generatePurchaseInvoicePdf(params: {
  purchase: PurchaseInvoice;
  businessProfile: BusinessProfile | null;
  settings: InvoiceTemplateSettings;
  paperSize?: PrintPaperSize;
}): Promise<string> {
  const { purchase, businessProfile, settings } = params;
  const doc = createPdfDoc(params.paperSize === 'a5' ? 'a5' : 'a4');
  const pw = doc.internal.pageSize.getWidth();
  const margin = 12;
  const [r, g, b] = hexToRgb(settings.headerColor);
  const identity = resolveBusinessIdentity(businessProfile, settings);

  doc.setFillColor(r, g, b);
  doc.rect(0, 0, pw, 4, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(identity.name, margin, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(`Receiving Branch: ${purchase.shopName}`, margin, 19);
  if (identity.gstin) doc.text(`GSTIN: ${identity.gstin}`, margin, 23);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(r, g, b);
  doc.text('PURCHASE INVOICE', pw - margin, 14, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Ref: ${purchase.purchaseRef}`, pw - margin, 19, { align: 'right' });
  doc.text(`Supplier Bill: ${purchase.supplierInvoiceNumber || 'N/A'}`, pw - margin, 23, { align: 'right' });
  doc.text(`Date: ${formatDate(purchase.purchaseDate)}`, pw - margin, 27, { align: 'right' });

  doc.setDrawColor(203, 213, 225);
  doc.line(margin, 31, pw - margin, 31);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('SUPPLIER', margin, 36);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(purchase.supplierName, margin, 40.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    [purchase.supplierPhone ? `Ph: ${purchase.supplierPhone}` : '', purchase.supplierGstin ? `GSTIN: ${purchase.supplierGstin}` : '', purchase.supplierState].filter(Boolean).join(' | '),
    margin,
    45
  );

  autoTable(doc, {
    startY: 50,
    showHead: 'everyPage',
    head: [['#', 'Product / Batch', 'Qty', 'Rate', 'Disc', 'Taxable', 'GST', 'Total']],
    body: purchase.items.map((item, idx) => [
      idx + 1,
      `${item.productName}${item.batchNumber ? `\nBatch: ${item.batchNumber}` : ''}`,
      `${formatNumber(item.quantity)} ${item.selectedUnit}`,
      item.unitPrice.toFixed(2),
      item.discountAmount.toFixed(2),
      item.taxableAmount.toFixed(2),
      purchase.mode === 'gst' ? `${item.gstRate}% (${item.totalTaxAmount.toFixed(2)})` : '-',
      item.lineTotal.toFixed(2),
    ]),
    margin: { left: margin, right: margin, bottom: 16 },
    headStyles: { fillColor: [r, g, b], textColor: [255, 255, 255], fontSize: 7.5 },
    bodyStyles: { fontSize: 7.4, textColor: [15, 23, 42] },
    theme: 'grid',
  });

  const endY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 80) + 6;
  const rx = pw - margin - 68;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(r, g, b);
  doc.text('Grand Total', rx, endY);
  doc.text(formatPdfINR(purchase.totals.grandTotal), pw - margin, endY, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(4, 120, 87);
  doc.text('Amount Paid', rx, endY + 5);
  doc.text(formatPdfINR(purchase.amountPaid), pw - margin, endY + 5, { align: 'right' });
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('Balance Due', rx, endY + 10);
  doc.text(formatPdfINR(purchase.balanceDue), pw - margin, endY + 10, { align: 'right' });

  const filename = buildInvoicePdfFilename(purchase.purchaseRef);
  addPageNumbers(doc, 'Purchase Record · TradeNova ERP');
  doc.save(filename);
  return filename;
}

export async function generatePartyStatementPdf(params: {
  partyType: 'customer' | 'supplier';
  partyName: string;
  partyPhone?: string;
  partyGstin?: string;
  partyAddress?: string;
  businessProfile: BusinessProfile | null;
  settings: InvoiceTemplateSettings;
  statement: StatementResult;
  fromDate?: string;
  toDate?: string;
}): Promise<string> {
  const { partyType, partyName, statement, businessProfile, settings } = params;
  const doc = createPdfDoc('a4');
  const pw = doc.internal.pageSize.getWidth();
  const margin = 12;
  const [r, g, b] = hexToRgb(settings.headerColor);
  const identity = resolveBusinessIdentity(businessProfile, settings);

  doc.setFillColor(r, g, b);
  doc.rect(0, 0, pw, 4, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(identity.name, margin, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(71, 85, 105);
  if (identity.address) doc.text(identity.address, margin, 19, { maxWidth: 100 });
  if (identity.gstin) doc.text(`GSTIN: ${identity.gstin}`, margin, 25);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(r, g, b);
  doc.text(
    partyType === 'customer' ? 'CUSTOMER STATEMENT' : 'SUPPLIER STATEMENT',
    pw - margin,
    14,
    { align: 'right' }
  );
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(partyName, pw - margin, 20, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  if (params.partyPhone) doc.text(`Ph: ${params.partyPhone}`, pw - margin, 24.5, { align: 'right' });
  if (params.partyGstin) doc.text(`GSTIN: ${params.partyGstin}`, pw - margin, 28.5, { align: 'right' });

  doc.setDrawColor(203, 213, 225);
  doc.line(margin, 33, pw - margin, 33);

  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  const sideTag = (v: number) =>
    v === 0 ? 'Settled' : partyType === 'customer' ? (v > 0 ? 'Dr' : 'Cr Adv') : v > 0 ? 'Cr' : 'Dr Adv';

  doc.text(
    `Period: ${params.fromDate || 'Beginning'} to ${params.toDate || 'Today'}   |   Brought Forward: ${formatPdfINR(Math.abs(statement.broughtForward))} (${sideTag(statement.broughtForward)})   |   Closing: ${formatPdfINR(Math.abs(statement.closingBalance))} (${sideTag(statement.closingBalance)})`,
    margin,
    38.5
  );

  autoTable(doc, {
    startY: 43,
    showHead: 'everyPage',
    head: [['Date', 'Reference', 'Particulars', 'Debit', 'Credit', 'Balance']],
    body: [
      [
        params.fromDate || '-',
        'OPENING',
        'Balance brought forward',
        '-',
        '-',
        `${formatPdfINR(Math.abs(statement.broughtForward))} ${sideTag(statement.broughtForward)}`,
      ],
      ...statement.rows.map((row) => [
        row.entryDate,
        row.referenceNumber,
        row.description,
        row.debit > 0 ? formatPdfINR(row.debit) : '-',
        row.credit > 0 ? formatPdfINR(row.credit) : '-',
        `${formatPdfINR(Math.abs(row.runningBalance))} ${sideTag(row.runningBalance)}`,
      ]),
    ],
    margin: { left: margin, right: margin, bottom: 16 },
    headStyles: { fillColor: [r, g, b], textColor: [255, 255, 255], fontSize: 7.5 },
    bodyStyles: { fontSize: 7.2, textColor: [15, 23, 42] },
    theme: 'grid',
  });

  const safe = partyName.replace(/[^a-zA-Z0-9_-]+/g, '-');
  const filename = `TradeNova-${partyType === 'customer' ? 'Customer' : 'Supplier'}-Statement-${safe}.pdf`;
  addPageNumbers(doc, 'Account Statement · TradeNova ERP');
  doc.save(filename);
  return filename;
}

export async function generatePaymentReceiptPdf(params: {
  receiptNumber: string;
  receiptDate: string;
  partyType: 'customer' | 'supplier';
  partyName: string;
  shopName: string;
  paymentMode: string;
  reference?: string;
  amount: number;
  notes?: string;
  businessProfile: BusinessProfile | null;
  settings: InvoiceTemplateSettings;
}): Promise<string> {
  const { businessProfile, settings } = params;
  const doc = createPdfDoc('a5');
  const pw = doc.internal.pageSize.getWidth();
  const margin = 10;
  const [r, g, b] = hexToRgb(settings.headerColor);
  const identity = resolveBusinessIdentity(businessProfile, settings);

  doc.setFillColor(r, g, b);
  doc.rect(0, 0, pw, 4, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(identity.name, margin, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  if (identity.address) doc.text(identity.address, margin, 18.5, { maxWidth: 85 });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(r, g, b);
  doc.text(params.partyType === 'customer' ? 'PAYMENT RECEIPT' : 'PAYMENT VOUCHER', pw - margin, 14, {
    align: 'right',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(params.receiptNumber, pw - margin, 19, { align: 'right' });
  doc.text(`Date: ${formatDate(params.receiptDate)}`, pw - margin, 23, { align: 'right' });

  doc.setDrawColor(203, 213, 225);
  doc.line(margin, 28, pw - margin, 28);

  let y = 36;
  const row = (label: string, val: string) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(label, margin, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(val, margin + 38, y, { maxWidth: pw - margin * 2 - 38 });
    y += 8;
  };

  row(params.partyType === 'customer' ? 'Received From' : 'Paid To', params.partyName);
  row('Branch / Shop', params.shopName);
  row('Amount', formatPdfINR(params.amount));
  row('In Words', amountInWordsINR(params.amount).replace('Rupees ', 'INR '));
  y += 2;
  row('Payment Mode', params.paymentMode);
  row('UTR / Ref #', params.reference || '—');
  if (params.notes) row('Remarks', params.notes);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text(`For ${identity.name}`, pw - margin, 150, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text(settings.signatureLabel || 'Authorised Signatory', pw - margin, 166, { align: 'right' });

  const filename = buildInvoicePdfFilename(params.receiptNumber);
  addPageNumbers(doc, 'Payment Receipt · TradeNova ERP');
  doc.save(filename);
  return filename;
}

export function generateTestPagePdf(
  businessProfile: BusinessProfile | null,
  settings: InvoiceTemplateSettings
): string {
  const doc = createPdfDoc(settings.paperSize, 130);
  const pw = doc.internal.pageSize.getWidth();
  const [r, g, b] = hexToRgb(settings.headerColor);
  const identity = resolveBusinessIdentity(businessProfile, settings);

  doc.setFillColor(r, g, b);
  doc.rect(0, 0, pw, 6, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(settings.paperSize.startsWith('thermal') ? 9 : 13);
  doc.setTextColor(15, 23, 42);
  doc.text('TradeNova ERP Print Test', pw / 2, 18, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Business: ${identity.name}`, pw / 2, 26, { align: 'center' });
  doc.text(`Paper: ${settings.paperSize.toUpperCase()}`, pw / 2, 32, { align: 'center' });
  doc.text(`Sample INR: ${formatPdfINR(123456.78)}`, pw / 2, 38, { align: 'center' });
  doc.text(`Printed: ${new Date().toLocaleString('en-IN')}`, pw / 2, 44, { align: 'center' });

  const filename = `TradeNova-Test-Page-${settings.paperSize}.pdf`;
  doc.save(filename);
  return filename;
}
