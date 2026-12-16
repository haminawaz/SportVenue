type Cell = string | number | boolean | null | undefined;

/** A spreadsheet runs a cell that starts like this as a formula. A phone number such as +1 512 555 0110 is harmless. */
const FORMULA = /^[=+\-@\t\r]/;
const PHONE = /^\+[\d ().-]+$/;

function cell(value: Cell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  const safe = FORMULA.test(value) && !PHONE.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** One line of a CSV file. */
export const csvLine = (cells: Cell[]) => `${cells.map(cell).join(',')}\r\n`;

/** Tells Excel that the file is UTF-8. */
export const BOM = '\uFEFF';
