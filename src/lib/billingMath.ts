import type {
  DiscountType,
  Invoice,
  InvoiceLineCalculated,
  InvoiceLineInput,
  InvoiceMode,
  InvoicePayment,
  InvoiceTotalsCalculated,
  PaymentStatus,
  ProductUnit,
  TaxPricingMode,
} from '@/src/types/erp';

/**
 * Decimal-safe monetary arithmetic using integer paise (1 INR = 100 paise).
 * Prevents IEEE-754 floating point errors like 0.1 + 0.2 = 0.30000000000000004.
 */
export function toPaise(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round((amount + Number.EPSILON) * 100);
}

export function fromPaise(paise: number): number {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

export function roundMoney(amount: number): number {
  return fromPaise(toPaise(amount));
}

export function mulRateQtyPaise(rateInr: number, qty: number): number {
  // High precision intermediate multiplication (rate in paise * qty scaled by 1000)
  const ratePaise = toPaise(rateInr);
  const qtyMilli = Math.round((qty + Number.EPSILON) * 1000);
  if (!Number.isFinite(ratePaise) || !Number.isFinite(qtyMilli)) return 0;
  return Math.round((ratePaise * qtyMilli) / 1000);
}

export function percentOfPaise(basePaise: number, percent: number): number {
  const pctBasis = Math.round((percent + Number.EPSILON) * 100); // e.g. 18.5% -> 1850
  return Math.round((basePaise * pctBasis) / 10000);
}

/**
 * Compute Indian financial year string (e.g. "2026-27") for a given YYYY-MM-DD or ISO date.
 */
export function computeFinancialYear(dateStr: string, startMonth = 4): string {
  const parsed = dateStr ? new Date(dateStr) : new Date();
  const safe = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const year = safe.getFullYear();
  const month = safe.getMonth() + 1; // 1..12
  if (startMonth === 1) {
    return `${year}`;
  }
  const fyStart = month >= startMonth ? year : year - 1;
  const fyEndShort = String((fyStart + 1) % 100).padStart(2, '0');
  return `${fyStart}-${fyEndShort}`;
}

export function formatInvoiceNumber(
  prefix: string,
  financialYear: string,
  mode: InvoiceMode,
  sequence: number
): string {
  const cleanPrefix = (prefix || 'TN').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'TN';
  const modeTag = mode === 'gst' ? '' : '-NG';
  const seqStr = String(Math.max(1, Math.floor(sequence))).padStart(4, '0');
  return `${cleanPrefix}${modeTag}/${financialYear}/${seqStr}`;
}

export function formatReturnNumber(prefix: string, financialYear: string, sequence: number): string {
  const cleanPrefix = (prefix || 'TN').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'TN';
  const seqStr = String(Math.max(1, Math.floor(sequence))).padStart(4, '0');
  return `${cleanPrefix}-CN/${financialYear}/${seqStr}`;
}

/**
 * Standard wholesale packaging conversion factors relative to base piece/unit.
 */
export interface PackagingConversionPreset {
  unit: ProductUnit;
  label: string;
  defaultFactor: number;
}

export const BILLING_UNITS: PackagingConversionPreset[] = [
  { unit: 'pcs', label: 'Piece (pcs)', defaultFactor: 1 },
  { unit: 'pack', label: 'Packet (pack)', defaultFactor: 10 },
  { unit: 'box', label: 'Box', defaultFactor: 12 },
  { unit: 'carton', label: 'Carton', defaultFactor: 24 },
  { unit: 'dozen', label: 'Dozen', defaultFactor: 12 },
  { unit: 'kg', label: 'Kilogram (kg)', defaultFactor: 1 },
  { unit: 'gm', label: 'Gram (gm)', defaultFactor: 0.001 },
  { unit: 'ltr', label: 'Litre (ltr)', defaultFactor: 1 },
  { unit: 'ml', label: 'Millilitre (ml)', defaultFactor: 0.001 },
  { unit: 'meter', label: 'Meter', defaultFactor: 1 },
  { unit: 'set', label: 'Set', defaultFactor: 1 },
];

export function resolveUnitConversionFactor(
  selectedUnit: ProductUnit,
  baseUnit: ProductUnit,
  customFactor?: number
): number {
  if (selectedUnit === baseUnit) return 1;
  if (customFactor && Number.isFinite(customFactor) && customFactor > 0) {
    return customFactor;
  }
  // Metric conversions
  if (selectedUnit === 'gm' && baseUnit === 'kg') return 0.001;
  if (selectedUnit === 'kg' && baseUnit === 'gm') return 1000;
  if (selectedUnit === 'ml' && baseUnit === 'ltr') return 0.001;
  if (selectedUnit === 'ltr' && baseUnit === 'ml') return 1000;
  if (selectedUnit === 'dozen' && baseUnit === 'pcs') return 12;

  const preset = BILLING_UNITS.find((u) => u.unit === selectedUnit);
  if (preset && (baseUnit === 'pcs' || baseUnit === 'pack' || baseUnit === 'box')) {
    if (selectedUnit === 'carton' && baseUnit === 'box') return 4;
    if (selectedUnit === 'carton' && baseUnit === 'pack') return 12;
    if (selectedUnit === 'box' && baseUnit === 'pack') return 6;
    return preset.defaultFactor;
  }
  return 1;
}

export function normalizeStateName(state: string): string {
  return state.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function isInterStateSupply(businessState: string, placeOfSupply: string): boolean {
  if (!businessState.trim() || !placeOfSupply.trim()) return false;
  return normalizeStateName(businessState) !== normalizeStateName(placeOfSupply);
}

/**
 * Calculate a single invoice line item in integer paise.
 */
export function calculateInvoiceLine(
  line: InvoiceLineInput,
  options: {
    mode: InvoiceMode;
    taxPricingMode: TaxPricingMode;
    isInterState: boolean;
  }
): InvoiceLineCalculated {
  const qty = Math.max(0, Number.isFinite(line.quantity) ? line.quantity : 0);
  const rate = Math.max(0, Number.isFinite(line.unitPrice) ? line.unitPrice : 0);
  const factor = Math.max(0.0001, Number.isFinite(line.conversionFactor) ? line.conversionFactor : 1);
  const gstRate = options.mode === 'gst' ? Math.max(0, Math.min(100, line.gstRate || 0)) : 0;

  const baseQtyDeducted = Math.round((qty * factor + Number.EPSILON) * 1000) / 1000;
  const grossPaise = mulRateQtyPaise(rate, qty);

  // Discount applied on gross line amount
  let discountPaise = 0;
  const rawDiscVal = Math.max(0, Number.isFinite(line.discountValue) ? line.discountValue : 0);
  if (line.discountType === 'percent') {
    discountPaise = percentOfPaise(grossPaise, Math.min(100, rawDiscVal));
  } else {
    discountPaise = Math.min(grossPaise, toPaise(rawDiscVal));
  }

  const netAfterDiscountPaise = Math.max(0, grossPaise - discountPaise);

  let taxablePaise = 0;
  let totalTaxPaise = 0;
  let lineTotalPaise = 0;

  if (options.mode === 'non_gst' || gstRate === 0) {
    taxablePaise = netAfterDiscountPaise;
    totalTaxPaise = 0;
    lineTotalPaise = netAfterDiscountPaise;
  } else if (options.taxPricingMode === 'inclusive') {
    // Net already includes GST: taxable = net * 100 / (100 + gstRate)
    taxablePaise = Math.round((netAfterDiscountPaise * 10000) / (10000 + Math.round(gstRate * 100)));
    totalTaxPaise = netAfterDiscountPaise - taxablePaise;
    lineTotalPaise = netAfterDiscountPaise;
  } else {
    // Exclusive tax: GST added on top of net taxable
    taxablePaise = netAfterDiscountPaise;
    totalTaxPaise = percentOfPaise(taxablePaise, gstRate);
    lineTotalPaise = taxablePaise + totalTaxPaise;
  }

  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;
  let cgstRate = 0;
  let sgstRate = 0;
  let igstRate = 0;

  if (options.mode === 'gst' && gstRate > 0) {
    if (options.isInterState) {
      igstRate = gstRate;
      igstPaise = totalTaxPaise;
    } else {
      cgstRate = gstRate / 2;
      sgstRate = gstRate / 2;
      cgstPaise = Math.floor(totalTaxPaise / 2);
      sgstPaise = totalTaxPaise - cgstPaise; // Ensures cgst + sgst === totalTaxPaise with zero rounding loss
    }
  }

  return {
    ...line,
    baseQtyDeducted,
    grossAmount: fromPaise(grossPaise),
    discountAmount: fromPaise(discountPaise),
    taxableAmount: fromPaise(taxablePaise),
    cgstRate,
    sgstRate,
    igstRate,
    cgstAmount: fromPaise(cgstPaise),
    sgstAmount: fromPaise(sgstPaise),
    igstAmount: fromPaise(igstPaise),
    totalTaxAmount: fromPaise(totalTaxPaise),
    lineTotal: fromPaise(lineTotalPaise),
  };
}

export interface CalculateInvoiceTotalsParams {
  lines: InvoiceLineInput[];
  mode: InvoiceMode;
  taxPricingMode: TaxPricingMode;
  businessState: string;
  placeOfSupply: string;
  invoiceDiscountType: DiscountType;
  invoiceDiscountValue: number;
  freightCharge: number;
  packingCharge: number;
  freightTaxRate: number; // 0 when not taxed or in Non-GST mode
  applyRoundOff: boolean;
  payments: Pick<InvoicePayment, 'amount' | 'method'>[];
}

export interface CalculateInvoiceResult {
  calculatedLines: InvoiceLineCalculated[];
  totals: InvoiceTotalsCalculated;
  hsnSummary: {
    hsnCode: string;
    taxableAmount: number;
    cgstAmount: number;
    sgstAmount: number;
    igstAmount: number;
    totalTaxAmount: number;
    gstRate: number;
  }[];
}

export function calculateInvoice(params: CalculateInvoiceTotalsParams): CalculateInvoiceResult {
  const isInterState =
    params.mode === 'gst' && isInterStateSupply(params.businessState, params.placeOfSupply);

  const calculatedLines = params.lines.map((line) =>
    calculateInvoiceLine(line, {
      mode: params.mode,
      taxPricingMode: params.taxPricingMode,
      isInterState,
    })
  );

  let grossSubtotalPaise = 0;
  let lineDiscountPaise = 0;
  let linesTaxablePaise = 0;
  let linesCgstPaise = 0;
  let linesSgstPaise = 0;
  let linesIgstPaise = 0;

  for (const cl of calculatedLines) {
    grossSubtotalPaise += toPaise(cl.grossAmount);
    lineDiscountPaise += toPaise(cl.discountAmount);
    linesTaxablePaise += toPaise(cl.taxableAmount);
    linesCgstPaise += toPaise(cl.cgstAmount);
    linesSgstPaise += toPaise(cl.sgstAmount);
    linesIgstPaise += toPaise(cl.igstAmount);
  }

  // Invoice-level discount is applied proportionally against taxable value
  const rawInvDisc = Math.max(
    0,
    Number.isFinite(params.invoiceDiscountValue) ? params.invoiceDiscountValue : 0
  );
  let invoiceDiscountPaise = 0;
  if (params.invoiceDiscountType === 'percent') {
    invoiceDiscountPaise = percentOfPaise(linesTaxablePaise, Math.min(100, rawInvDisc));
  } else {
    invoiceDiscountPaise = Math.min(linesTaxablePaise, toPaise(rawInvDisc));
  }

  // Proportionally reduce line taxes when an invoice-level discount is applied
  const ratio = linesTaxablePaise > 0 ? (linesTaxablePaise - invoiceDiscountPaise) / linesTaxablePaise : 1;
  const adjustedTaxablePaise = Math.max(0, linesTaxablePaise - invoiceDiscountPaise);

  let totalCgstPaise = invoiceDiscountPaise > 0 ? Math.round(linesCgstPaise * ratio) : linesCgstPaise;
  let totalSgstPaise = invoiceDiscountPaise > 0 ? Math.round(linesSgstPaise * ratio) : linesSgstPaise;
  let totalIgstPaise = invoiceDiscountPaise > 0 ? Math.round(linesIgstPaise * ratio) : linesIgstPaise;

  // Freight & packing
  const freightPaise = Math.max(0, toPaise(params.freightCharge));
  const packingPaise = Math.max(0, toPaise(params.packingCharge));
  const extraChargesPaise = freightPaise + packingPaise;
  const effectiveFreightGst = params.mode === 'gst' ? Math.max(0, params.freightTaxRate || 0) : 0;

  let extraTaxPaise = 0;
  if (extraChargesPaise > 0 && effectiveFreightGst > 0) {
    extraTaxPaise = percentOfPaise(extraChargesPaise, effectiveFreightGst);
    if (isInterState) {
      totalIgstPaise += extraTaxPaise;
    } else {
      const half = Math.floor(extraTaxPaise / 2);
      totalCgstPaise += half;
      totalSgstPaise += extraTaxPaise - half;
    }
  }

  const totalTaxPaise = totalCgstPaise + totalSgstPaise + totalIgstPaise;
  const preRoundGrandTotalPaise = adjustedTaxablePaise + extraChargesPaise + totalTaxPaise;

  let roundOffPaise = 0;
  let grandTotalPaise = preRoundGrandTotalPaise;
  if (params.applyRoundOff) {
    const roundedRupees = Math.round(preRoundGrandTotalPaise / 100) * 100;
    roundOffPaise = roundedRupees - preRoundGrandTotalPaise;
    grandTotalPaise = roundedRupees;
  }

  // Payments (exclude credit method from immediate paid amount)
  let amountPaidPaise = 0;
  for (const pay of params.payments) {
    if (pay.method !== 'credit') {
      amountPaidPaise += Math.max(0, toPaise(pay.amount));
    }
  }
  const balanceDuePaise = Math.max(0, grandTotalPaise - amountPaidPaise);
  const changeReturnPaise = Math.max(0, amountPaidPaise - grandTotalPaise);

  let paymentStatus: PaymentStatus = 'unpaid';
  if (grandTotalPaise === 0 || balanceDuePaise === 0) {
    paymentStatus = 'paid';
  } else if (amountPaidPaise > 0) {
    paymentStatus = 'partial';
  }

  // HSN summary grouped by HSN + GST rate
  const hsnMap = new Map<
    string,
    {
      hsnCode: string;
      gstRate: number;
      taxablePaise: number;
      cgstPaise: number;
      sgstPaise: number;
      igstPaise: number;
    }
  >();

  for (const cl of calculatedLines) {
    const hsnKey = `${cl.hsnCode || 'N/A'}__${cl.gstRate}`;
    const entry = hsnMap.get(hsnKey) ?? {
      hsnCode: cl.hsnCode || 'N/A',
      gstRate: params.mode === 'gst' ? cl.gstRate : 0,
      taxablePaise: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
    };
    entry.taxablePaise += toPaise(cl.taxableAmount);
    entry.cgstPaise += toPaise(cl.cgstAmount);
    entry.sgstPaise += toPaise(cl.sgstAmount);
    entry.igstPaise += toPaise(cl.igstAmount);
    hsnMap.set(hsnKey, entry);
  }

  const hsnSummary = Array.from(hsnMap.values()).map((h) => ({
    hsnCode: h.hsnCode,
    gstRate: h.gstRate,
    taxableAmount: fromPaise(h.taxablePaise),
    cgstAmount: fromPaise(h.cgstPaise),
    sgstAmount: fromPaise(h.sgstPaise),
    igstAmount: fromPaise(h.igstPaise),
    totalTaxAmount: fromPaise(h.cgstPaise + h.sgstPaise + h.igstPaise),
  }));

  const totals: InvoiceTotalsCalculated = {
    isInterState,
    grossSubtotal: fromPaise(grossSubtotalPaise),
    lineDiscountTotal: fromPaise(lineDiscountPaise),
    invoiceDiscountAmount: fromPaise(invoiceDiscountPaise),
    totalDiscount: fromPaise(lineDiscountPaise + invoiceDiscountPaise),
    taxableSubtotal: fromPaise(adjustedTaxablePaise),
    freightCharge: fromPaise(freightPaise),
    packingCharge: fromPaise(packingPaise),
    freightTaxAmount: fromPaise(extraTaxPaise),
    cgstTotal: fromPaise(totalCgstPaise),
    sgstTotal: fromPaise(totalSgstPaise),
    igstTotal: fromPaise(totalIgstPaise),
    totalTax: fromPaise(totalTaxPaise),
    preRoundGrandTotal: fromPaise(preRoundGrandTotalPaise),
    roundOff: fromPaise(roundOffPaise),
    grandTotal: fromPaise(grandTotalPaise),
    amountPaid: fromPaise(amountPaidPaise),
    balanceDue: fromPaise(balanceDuePaise),
    changeReturn: fromPaise(changeReturnPaise),
    paymentStatus,
  };

  return { calculatedLines, totals, hsnSummary };
}

/**
 * Convert INR amount to words using Indian numbering system (Crore, Lakh, Thousand).
 */
const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigitsToWords(n: number): string {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return `${TENS[t]}${o ? ' ' + ONES[o] : ''}`;
}

function threeDigitsToWords(n: number): string {
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (h === 0) return twoDigitsToWords(rem);
  return `${ONES[h]} Hundred${rem ? ' ' + twoDigitsToWords(rem) : ''}`;
}

export function amountInWordsINR(amount: number): string {
  const totalPaise = Math.max(0, toPaise(amount));
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;

  if (rupees === 0 && paise === 0) return 'Rupees Zero Only';

  let rem = rupees;
  const crore = Math.floor(rem / 10000000);
  rem %= 10000000;
  const lakh = Math.floor(rem / 100000);
  rem %= 100000;
  const thousand = Math.floor(rem / 1000);
  rem %= 1000;

  const parts: string[] = [];
  if (crore > 0) parts.push(`${twoDigitsToWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitsToWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (rem > 0) parts.push(threeDigitsToWords(rem));

  const rupeeText = parts.length > 0 ? `Rupees ${parts.join(' ')}` : '';
  const paiseText = paise > 0 ? `${twoDigitsToWords(paise)} Paise` : '';

  if (rupeeText && paiseText) return `${rupeeText} and ${paiseText} Only`;
  return `${rupeeText || paiseText} Only`;
}

export function computeInvoiceBalanceSummary(invoice: Pick<Invoice, 'totals' | 'payments' | 'returnedAmount'>): {
  netPayable: number;
  amountPaid: number;
  balanceDue: number;
  paymentStatus: PaymentStatus;
} {
  const grandPaise = toPaise(invoice.totals.grandTotal);
  const returnedPaise = toPaise(invoice.returnedAmount ?? 0);
  const netPayablePaise = Math.max(0, grandPaise - returnedPaise);
  const paidPaise = invoice.payments
    .filter((p) => p.method !== 'credit')
    .reduce((sum, p) => sum + toPaise(p.amount), 0);
  const balancePaise = Math.max(0, netPayablePaise - paidPaise);

  let paymentStatus: PaymentStatus = 'unpaid';
  if (netPayablePaise === 0 || balancePaise === 0) paymentStatus = 'paid';
  else if (paidPaise > 0) paymentStatus = 'partial';

  return {
    netPayable: fromPaise(netPayablePaise),
    amountPaid: fromPaise(paidPaise),
    balanceDue: fromPaise(balancePaise),
    paymentStatus,
  };
}
