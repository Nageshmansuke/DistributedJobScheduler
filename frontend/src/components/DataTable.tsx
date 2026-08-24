import type { ReactNode } from "react";

export type Column<T> = {
  header: string;
  cell: (row: T) => ReactNode;
  className?: string;
  mobileLabel?: string;
  mobileHidden?: boolean;
};

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  empty,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  empty?: ReactNode;
}) {
  if (rows.length === 0) {
    return empty ?? null;
  }

  return (
    <>
      <div className="hidden overflow-hidden rounded-xl border border-slate-800/80 md:block">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-900/80 text-[11px] uppercase tracking-wider text-slate-500">
            <tr>
              {columns.map((column) => (
                <th key={column.header} className={`px-3 py-2.5 font-medium ${column.className ?? ""}`}>
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)} className="border-t border-slate-800/80 hover:bg-slate-900/40">
                {columns.map((column) => (
                  <td key={column.header} className={`px-3 py-2.5 ${column.className ?? ""}`}>
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="space-y-3 md:hidden">
        {rows.map((row) => (
          <article key={rowKey(row)} className="pq-card space-y-2 p-4">
            {columns
              .filter((column) => !column.mobileHidden)
              .map((column) => (
                <div key={column.header} className="flex items-start justify-between gap-3">
                  <span className="text-[11px] uppercase tracking-wide text-slate-500">
                    {column.mobileLabel ?? column.header}
                  </span>
                  <div className="max-w-[70%] text-right text-sm text-slate-200">{column.cell(row)}</div>
                </div>
              ))}
          </article>
        ))}
      </div>
    </>
  );
}
