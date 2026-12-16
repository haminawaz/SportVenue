'use client';

import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import clsx from 'clsx';
import type { ReactNode } from 'react';

import { plural } from '@/lib/format';

import { Button } from './Button';

/** `head` is for the column that names the row. */
export type Column<T> = { label: string; cell: (row: T) => ReactNode; head?: boolean };

/**
 * A table that turns into one block for each row where there is no room for
 * columns. It looks at its own width, not that of the window. The roles are
 * there because `display: block` takes them away in some browsers.
 */
export function Table<T extends { id: string }>({ label, columns, rows }: { label: string; columns: Column<T>[]; rows: T[] }) {
  return (
    <div className="@container">
      <table role="table" aria-label={label} className="w-full border-collapse @max-3xl:block">
        <thead role="rowgroup" className="@max-3xl:hidden">
          <tr role="row">
            {columns.map((column) => (
              <th key={column.label} role="columnheader" scope="col" className="t-mini border-b border-border px-3 pb-2 text-left font-medium text-text-subtle first:pl-0 last:pr-0">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="@max-3xl:block">
          {rows.map((row) => (
            <tr key={row.id} role="row" className="border-b border-border last:border-0 @max-3xl:flex @max-3xl:flex-col @max-3xl:gap-2 @max-3xl:py-4 @max-3xl:first:pt-0 @max-3xl:last:pb-0">
              {columns.map((column) => {
                const Cell = column.head ? 'th' : 'td';
                return (
                  <Cell
                    key={column.label}
                    role={column.head ? 'rowheader' : 'cell'}
                    scope={column.head ? 'row' : undefined}
                    data-label={column.label}
                    className={clsx(
                      't-text min-w-0 text-left align-top break-words @3xl:px-3 @3xl:py-3 @3xl:first:pl-0 @3xl:last:pr-0',
                      !column.head && '@max-3xl:grid @max-3xl:grid-cols-[110px_minmax(0,1fr)] @max-3xl:gap-3 @max-3xl:before:text-text-subtle @max-3xl:before:content-[attr(data-label)]',
                    )}
                  >
                    <div className="min-w-0">{column.cell(row)}</div>
                  </Cell>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type PagerProps = { /** Counted from 1. */ page: number; size: number; total: number; busy?: boolean; onPage: (page: number) => void };

export function Pager({ page, size, total, busy, onPage }: PagerProps) {
  const last = Math.max(1, Math.ceil(total / size));
  const from = (page - 1) * size + 1;
  return (
    <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
      <p role="status" className="t-small text-text-muted tabular-nums">
        {last === 1 ? plural(total, 'result') : `${from}–${Math.min(total, page * size)} of ${plural(total, 'result')}`}
      </p>
      {last > 1 && (
        <div className="flex gap-2">
          <Button variant="secondary" icon={CaretLeft} disabled={page <= 1 || busy} onClick={() => onPage(page - 1)}>
            Previous
          </Button>
          <Button variant="secondary" icon={CaretRight} disabled={page >= last || busy} onClick={() => onPage(page + 1)}>
            Next
          </Button>
        </div>
      )}
    </nav>
  );
}
