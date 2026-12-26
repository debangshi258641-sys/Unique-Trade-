import React, { useMemo, useState } from 'react';
import { ArrowUpDown, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { formatINR, formatNumber } from '@/src/lib/format';

export interface ReportColumn<T> {
  key: string;
  label: string;
  align?: 'left' | 'right';
  format?: 'text' | 'currency' | 'number' | 'mono';
  accessor: (row: T) => string | number;
}

interface ReportDataTableProps<T> {
  rows: T[];
  columns: ReportColumn<T>[];
  pageSize?: number;
  emptyText?: string;
  onRowClick?: (row: T) => void;
  totalsRow?: (string | number)[];
}

export function ReportDataTable<T extends object>({
  rows,
  columns,
  pageSize = 20,
  emptyText = 'No records match the selected filters.',
  onRowClick,
  totalsRow,
}: ReportDataTableProps<T>) {
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) =>
      columns.some((col) => String(col.accessor(row) ?? '').toLowerCase().includes(q))
    );
  }, [rows, columns, search]);

  const sorted = useMemo(() => {
    if (!sortKey) return filtered;
    const col = columns.find((c) => c.key === sortKey);
    if (!col) return filtered;
    return [...filtered].sort((a, b) => {
      const av = col.accessor(a);
      const bv = col.accessor(b);
      if (typeof av === 'number' && typeof bv === 'number') {
        return sortDir === 'asc' ? av - bv : bv - av;
      }
      const cmp = String(av).localeCompare(String(bv));
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [filtered, columns, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = sorted.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleSort = (key: string) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('desc');
    }
    setPage(1);
  };

  const renderCell = (val: string | number, format?: ReportColumn<T>['format']) => {
    if (format === 'currency') return formatINR(Number(val) || 0);
    if (format === 'number') return formatNumber(Number(val) || 0);
    return String(val ?? '—');
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 print:hidden">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search rows..."
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 pl-8 pr-3 py-1.5 text-xs text-slate-800 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
          />
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          {sorted.length} row{sorted.length === 1 ? '' : 's'}
        </span>
      </div>

      {pageRows.length === 0 ? (
        <div className="px-6 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
          {emptyText}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-y border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs font-medium text-slate-600 dark:text-slate-400">
                {columns.map((col) => (
                  <th
                    key={col.key}
                    className={`py-2.5 px-3 whitespace-nowrap ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSort(col.key)}
                      className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer ${
                        col.align === 'right' ? 'flex-row-reverse' : ''
                      }`}
                    >
                      <span>{col.label}</span>
                      <ArrowUpDown className="h-3 w-3 opacity-50" />
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {pageRows.map((row, idx) => (
                <tr
                  key={idx}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={
                    onRowClick
                      ? 'hover:bg-blue-50/60 dark:hover:bg-blue-950/30 cursor-pointer transition-colors'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors'
                  }
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`py-2 px-3 whitespace-nowrap ${
                        col.align === 'right'
                          ? 'text-right font-mono tabular-nums text-slate-900 dark:text-slate-100'
                          : col.format === 'mono'
                            ? 'font-mono text-xs text-slate-700 dark:text-slate-300'
                            : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {renderCell(col.accessor(row), col.format)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {totalsRow && totalsRow.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 font-semibold text-xs">
                  {columns.map((col, idx) => (
                    <td
                      key={col.key}
                      className={`py-2.5 px-3 whitespace-nowrap ${
                        col.align === 'right' ? 'text-right font-mono tabular-nums' : 'text-left'
                      }`}
                    >
                      {totalsRow[idx] !== undefined && totalsRow[idx] !== ''
                        ? typeof totalsRow[idx] === 'number' && col.format === 'currency'
                          ? formatINR(Number(totalsRow[idx]))
                          : String(totalsRow[idx])
                        : ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between px-4 pb-3 text-xs text-slate-500 dark:text-slate-400 print:hidden">
          <span className="tabular-nums">
            Page {safePage} of {totalPages}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
