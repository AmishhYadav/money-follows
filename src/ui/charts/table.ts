// The "Show as table" alternative to a chart: the same numbers as a real table. Built from plain
// rows so the text (and Hide amounts masking) is decided by the caller and tests can read it.

export interface TableModel {
  /** Read by screen readers (the table's caption). */
  caption: string;
  head: string[];
  rows: string[][];
  /** Columns that hold numbers are right-aligned, from this index on (default 1: the first column is the label). */
  numericFrom?: number;
}

export interface Column<T> {
  label: string;
  value: (row: T) => string;
}

export function tableFrom<T>(caption: string, columns: Array<Column<T>>, rows: T[], numericFrom = 1): TableModel {
  return { caption, head: columns.map((c) => c.label), rows: rows.map((r) => columns.map((c) => c.value(r))), numericFrom };
}

/** A table is worth showing only when there is something in it. */
export const hasRows = (t: TableModel): boolean => t.rows.length > 0;
