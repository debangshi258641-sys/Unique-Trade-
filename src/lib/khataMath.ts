import type {
  Customer,
  CustomerLedgerEntry,
  PaymentMethod,
  Supplier,
  SupplierLedgerEntry,
} from '@/src/types/erp';
import { fromPaise, toPaise } from './billingMath';

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Adds whole calendar days to a YYYY-MM-DD date string in UTC so DST never shifts dates.
 */
export function computeDueDate(docDate: string, paymentTermsDays: number): string {
  const clean = (docDate || todayIsoDate()).slice(0, 10);
  const parsed = new Date(`${clean}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return clean;
  const days = Math.max(0, Math.floor(Number.isFinite(paymentTermsDays) ? paymentTermsDays : 0));
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

export function computeDaysOverdue(dueDate: string, referenceDateIso?: string): number {
  const cleanDue = (dueDate || '').slice(0, 10);
  const cleanRef = (referenceDateIso || todayIsoDate()).slice(0, 10);
  const due = new Date(`${cleanDue}T00:00:00Z`);
  const ref = new Date(`${cleanRef}T00:00:00Z`);
  if (Number.isNaN(due.getTime()) || Number.isNaN(ref.getTime())) return 0;
  const diffDays = Math.floor((ref.getTime() - due.getTime()) / (1000 * 60 * 60 * 24));
  return Math.max(0, diffDays);
}

export type AgingBucketKey = 'current' | 'days_1_30' | 'days_31_60' | 'days_61_90' | 'days_90_plus';

export function resolveAgingBucket(daysOverdue: number): AgingBucketKey {
  if (daysOverdue <= 0) return 'current';
  if (daysOverdue <= 30) return 'days_1_30';
  if (daysOverdue <= 60) return 'days_31_60';
  if (daysOverdue <= 90) return 'days_61_90';
  return 'days_90_plus';
}

export interface AgingSummaryBuckets {
  current: number;
  days_1_30: number;
  days_31_60: number;
  days_61_90: number;
  days_90_plus: number;
  overdueTotal: number;
  grandTotal: number;
}

export function computeAgingBuckets(
  items: { balanceDue: number; daysOverdue: number }[]
): AgingSummaryBuckets {
  let current = 0;
  let days_1_30 = 0;
  let days_31_60 = 0;
  let days_61_90 = 0;
  let days_90_plus = 0;

  for (const item of items) {
    const paise = Math.max(0, toPaise(item.balanceDue));
    if (paise === 0) continue;
    const bucket = resolveAgingBucket(item.daysOverdue);
    if (bucket === 'current') current += paise;
    else if (bucket === 'days_1_30') days_1_30 += paise;
    else if (bucket === 'days_31_60') days_31_60 += paise;
    else if (bucket === 'days_61_90') days_61_90 += paise;
    else days_90_plus += paise;
  }

  const overdueTotal = days_1_30 + days_31_60 + days_61_90 + days_90_plus;
  const grandTotal = current + overdueTotal;

  return {
    current: fromPaise(current),
    days_1_30: fromPaise(days_1_30),
    days_31_60: fromPaise(days_31_60),
    days_61_90: fromPaise(days_61_90),
    days_90_plus: fromPaise(days_90_plus),
    overdueTotal: fromPaise(overdueTotal),
    grandTotal: fromPaise(grandTotal),
  };
}

export interface CustomerBalanceSummary {
  openingDebit: number;
  openingCredit: number;
  totalDebit: number;
  totalCredit: number;
  netBalance: number; // positive = customer owes us (Dr), negative = advance from customer (Cr)
  absBalance: number;
  balanceType: 'receivable' | 'advance' | 'settled';
  creditLimit: number;
  creditUtilizationPct: number;
  isOverLimit: boolean;
}

/**
 * Decimal-safe Customer Khata balance computation.
 * Positive net balance = Receivable (Dr); Negative net balance = Advance (Cr).
 */
export function computeCustomerBalance(
  customer: Pick<Customer, 'openingBalance' | 'openingBalanceType' | 'creditLimit'>,
  entries: Pick<CustomerLedgerEntry, 'debit' | 'credit'>[]
): CustomerBalanceSummary {
  const openingPaise = Math.max(0, toPaise(customer.openingBalance));
  const openingDebitPaise = customer.openingBalanceType === 'receivable' ? openingPaise : 0;
  const openingCreditPaise = customer.openingBalanceType === 'advance' ? openingPaise : 0;

  let debitPaise = 0;
  let creditPaise = 0;
  for (const e of entries) {
    debitPaise += Math.max(0, toPaise(e.debit));
    creditPaise += Math.max(0, toPaise(e.credit));
  }

  const netPaise = openingDebitPaise - openingCreditPaise + debitPaise - creditPaise;
  const limitPaise = Math.max(0, toPaise(customer.creditLimit));
  const creditUtilizationPct =
    limitPaise > 0 && netPaise > 0 ? Math.round((netPaise / limitPaise) * 1000) / 10 : 0;

  return {
    openingDebit: fromPaise(openingDebitPaise),
    openingCredit: fromPaise(openingCreditPaise),
    totalDebit: fromPaise(debitPaise),
    totalCredit: fromPaise(creditPaise),
    netBalance: fromPaise(netPaise),
    absBalance: fromPaise(Math.abs(netPaise)),
    balanceType: netPaise > 0 ? 'receivable' : netPaise < 0 ? 'advance' : 'settled',
    creditLimit: fromPaise(limitPaise),
    creditUtilizationPct,
    isOverLimit: limitPaise > 0 && netPaise > limitPaise,
  };
}

export interface SupplierBalanceSummary {
  openingCredit: number;
  openingDebit: number;
  totalCredit: number;
  totalDebit: number;
  netBalance: number; // positive = we owe supplier (Cr), negative = advance paid to supplier (Dr)
  absBalance: number;
  balanceType: 'payable' | 'advance' | 'settled';
}

/**
 * Decimal-safe Supplier Khata balance computation.
 * Positive net balance = Payable (Cr); Negative net balance = Advance Paid (Dr).
 */
export function computeSupplierBalance(
  supplier: Pick<Supplier, 'openingBalance' | 'openingBalanceType'>,
  entries: Pick<SupplierLedgerEntry, 'debit' | 'credit'>[]
): SupplierBalanceSummary {
  const openingPaise = Math.max(0, toPaise(supplier.openingBalance));
  const openingCreditPaise = supplier.openingBalanceType === 'payable' ? openingPaise : 0;
  const openingDebitPaise = supplier.openingBalanceType === 'advance' ? openingPaise : 0;

  let creditPaise = 0;
  let debitPaise = 0;
  for (const e of entries) {
    creditPaise += Math.max(0, toPaise(e.credit));
    debitPaise += Math.max(0, toPaise(e.debit));
  }

  const netPaise = openingCreditPaise - openingDebitPaise + creditPaise - debitPaise;

  return {
    openingCredit: fromPaise(openingCreditPaise),
    openingDebit: fromPaise(openingDebitPaise),
    totalCredit: fromPaise(creditPaise),
    totalDebit: fromPaise(debitPaise),
    netBalance: fromPaise(netPaise),
    absBalance: fromPaise(Math.abs(netPaise)),
    balanceType: netPaise > 0 ? 'payable' : netPaise < 0 ? 'advance' : 'settled',
  };
}

export interface StatementLedgerInput {
  id: string;
  entryDate: string;
  createdAt: string;
  referenceNumber: string;
  entryType: string;
  description: string;
  debit: number;
  credit: number;
  shopId?: string;
}

export interface StatementRow extends StatementLedgerInput {
  runningBalance: number;
}

export interface StatementResult {
  broughtForward: number;
  periodDebit: number;
  periodCredit: number;
  closingBalance: number;
  rows: StatementRow[];
}

/**
 * Builds a chronological statement with brought-forward balance and running balances.
 * For customers: normalSide = 'debit' (debit increases receivable, credit decreases it).
 * For suppliers: normalSide = 'credit' (credit increases payable, debit decreases it).
 */
export function buildStatementWithRunningBalance(params: {
  openingSignedBalance: number; // positive = receivable (customer) or payable (supplier)
  entries: StatementLedgerInput[];
  normalSide: 'debit' | 'credit';
  fromDate?: string;
  toDate?: string;
}): StatementResult {
  const { openingSignedBalance, entries, normalSide, fromDate, toDate } = params;
  const sorted = [...entries].sort((a, b) => {
    const d = (a.entryDate || '').localeCompare(b.entryDate || '');
    return d !== 0 ? d : (a.createdAt || '').localeCompare(b.createdAt || '');
  });

  let bfPaise = toPaise(openingSignedBalance);
  let periodDebitPaise = 0;
  let periodCreditPaise = 0;
  const rows: StatementRow[] = [];

  const signedDelta = (debitPaise: number, creditPaise: number) =>
    normalSide === 'debit' ? debitPaise - creditPaise : creditPaise - debitPaise;

  const inRange: StatementLedgerInput[] = [];
  for (const e of sorted) {
    const dateKey = (e.entryDate || '').slice(0, 10);
    if (fromDate && dateKey < fromDate) {
      bfPaise += signedDelta(Math.max(0, toPaise(e.debit)), Math.max(0, toPaise(e.credit)));
      continue;
    }
    if (toDate && dateKey > toDate) {
      continue;
    }
    inRange.push(e);
  }

  let runningPaise = bfPaise;
  for (const e of inRange) {
    const dPaise = Math.max(0, toPaise(e.debit));
    const cPaise = Math.max(0, toPaise(e.credit));
    periodDebitPaise += dPaise;
    periodCreditPaise += cPaise;
    runningPaise += signedDelta(dPaise, cPaise);
    rows.push({
      ...e,
      runningBalance: fromPaise(runningPaise),
    });
  }

  return {
    broughtForward: fromPaise(bfPaise),
    periodDebit: fromPaise(periodDebitPaise),
    periodCredit: fromPaise(periodCreditPaise),
    closingBalance: fromPaise(runningPaise),
    rows,
  };
}

export function formatVoucherNumber(
  prefix: string,
  financialYear: string,
  kind: 'receipt' | 'payment' | 'journal',
  sequence: number
): string {
  const cleanPrefix = (prefix || 'TN').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'TN';
  const tag = kind === 'receipt' ? 'RCP' : kind === 'payment' ? 'PAY' : 'JV';
  return `${cleanPrefix}-${tag}/${financialYear}/${String(Math.max(1, Math.floor(sequence))).padStart(4, '0')}`;
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  upi: 'UPI',
  bank_transfer: 'Bank Transfer',
  cheque: 'Cheque',
  card: 'Card',
  credit: 'Credit',
};

export function normalizePhoneForWhatsApp(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

export function buildWhatsAppReminderUrl(phone: string, message: string): string | null {
  const normalized = normalizePhoneForWhatsApp(phone);
  if (normalized.length < 10) return null;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

export function buildCustomerReminderMessage(params: {
  businessName: string;
  customerName: string;
  outstandingAmount: number;
  overdueAmount: number;
  oldestDueDate?: string;
  invoiceCount: number;
  businessPhone?: string;
}): string {
  const amt = params.outstandingAmount.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const overdueLine =
    params.overdueAmount > 0
      ? `\nOverdue Amount: ₹${params.overdueAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${params.oldestDueDate ? ` (since ${params.oldestDueDate})` : ''}`
      : '';
  const invLine = params.invoiceCount > 0 ? `\nOpen Invoices: ${params.invoiceCount}` : '';
  const phoneLine = params.businessPhone ? `\nContact: ${params.businessPhone}` : '';

  return [
    `Dear ${params.customerName},`,
    '',
    `This is a gentle payment reminder from *${params.businessName}*.`,
    `Total Outstanding Balance: *₹${amt}*${overdueLine}${invLine}`,
    '',
    'Kindly arrange the payment at your earliest convenience and share the UTR/reference if paid via UPI or bank transfer.',
    '',
    `Thank you,`,
    `${params.businessName}${phoneLine}`,
  ].join('\n');
}

export function buildSupplierReminderMessage(params: {
  businessName: string;
  supplierName: string;
  payableAmount: number;
  overdueAmount: number;
  oldestDueDate?: string;
  billCount: number;
}): string {
  const amt = params.payableAmount.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const overdueLine =
    params.overdueAmount > 0
      ? `\nOverdue Bills Total: ₹${params.overdueAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${params.oldestDueDate ? ` (due ${params.oldestDueDate})` : ''}`
      : '';
  const billLine = params.billCount > 0 ? `\nOpen Bills: ${params.billCount}` : '';

  return [
    `Hello ${params.supplierName},`,
    '',
    `Statement reconciliation update from *${params.businessName}*:`,
    `Current Payable Balance: *₹${amt}*${overdueLine}${billLine}`,
    '',
    'Please share your updated bank/UPI details or confirm receipt of any pending remittance.',
    '',
    `Regards,`,
    `${params.businessName}`,
  ].join('\n');
}
