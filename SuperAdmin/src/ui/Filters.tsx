'use client';

import { MagnifyingGlass } from '@phosphor-icons/react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { Button } from './Button';
import { SelectField, TextField } from './Field';

export type Filters = {
  get: (name: string) => string;
  /** Every change of a filter starts at the first page again. */
  set: (changes: Record<string, string>) => void;
  page: number;
  /** Whether anything is chosen. */
  active: boolean;
  clear: () => void;
  /** Changes when the filters were cleared from outside the form, so the form has to start again. */
  version: number;
};

/** Filters live in the address, so they survive a reload and a link to one owner and back. */
export function useFilters(): Filters {
  const params = useSearchParams();
  const pathname = usePathname();
  const here = params.toString();

  // `own` is what the form itself wrote last. An address that is suddenly empty without that was cleared: by the button, or by the link in the menu.
  const [seen, setSeen] = useState({ here, own: here, version: 0 });
  if (seen.here !== here) setSeen({ here, own: here, version: here === '' && seen.own !== '' ? seen.version + 1 : seen.version });

  const write = (next: URLSearchParams) => window.history.replaceState(null, '', next.size ? `${pathname}?${next}` : pathname);
  return {
    get: (name) => params.get(name) ?? '',
    set: (changes) => {
      // From the address as it is now: it can be newer than this render.
      const next = new URLSearchParams(window.location.search);
      next.delete('page');
      for (const [name, value] of Object.entries(changes)) {
        if (value) next.set(name, value);
        else next.delete(name);
      }
      setSeen((s) => ({ ...s, own: next.toString() }));
      write(next);
    },
    page: Math.max(1, Math.trunc(Number(params.get('page'))) || 1),
    active: [...params.keys()].some((name) => name !== 'page' && name !== 'sort'),
    clear: () => write(new URLSearchParams()),
    version: seen.version,
  };
}

/**
 * The filters in one row, with a way back to everything. The fields keep their
 * own value: the address follows a moment later, and would undo half a date.
 */
export function FilterBar({ filters, search, children }: { filters: Filters; search: string; children?: ReactNode }) {
  return (
    <form key={filters.version} role="search" onSubmit={(event) => event.preventDefault()} className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,170px),1fr))] items-end gap-3">
      <SearchField label={search} filters={filters} />
      {children}
      {filters.active && (
        <Button variant="ghost" className="justify-self-start" onClick={filters.clear}>
          Clear filters
        </Button>
      )}
    </form>
  );
}

function SearchField({ label, filters }: { label: string; filters: Filters }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div className="relative sm:col-span-2">
      <TextField
        label={label}
        required={false}
        type="search"
        maxLength={100}
        defaultValue={filters.get('q')}
        onChange={(event) => {
          const q = event.target.value.trim();
          clearTimeout(timer.current);
          timer.current = setTimeout(() => filters.set({ q }), 300);
        }}
        className="pl-9!"
      />
      <MagnifyingGlass size={17} aria-hidden className="pointer-events-none absolute bottom-2.75 left-3 text-text-subtle" />
    </div>
  );
}

type SelectProps = { filters: Filters; name: string; label: string; /** The choice that filters nothing. */ all: string; options: [value: string, label: string][] };

export function FilterSelect({ filters, name, label, all, options }: SelectProps) {
  return (
    <SelectField label={label} defaultValue={filters.get(name)} onChange={(event) => filters.set({ [name]: event.target.value })}>
      <option value="">{all}</option>
      {options.map(([value, text]) => (
        <option key={value} value={value}>
          {text}
        </option>
      ))}
    </SelectField>
  );
}

export function FilterDate({ filters, name, label }: { filters: Filters; name: string; label: string }) {
  return <TextField label={label} type="date" required={false} defaultValue={filters.get(name)} onChange={(event) => filters.set({ [name]: event.target.value })} />;
}
