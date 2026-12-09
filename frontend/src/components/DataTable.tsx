import { useMemo, useState } from 'react';
import { EmptyState } from './EmptyState';
import {
  compareTableValues,
  renderSortIcon,
  resolveAriaSort,
  type DataTableColumn,
  type SortDirection,
} from './table/dataTableHelpers';

export type { DataTableColumn, SortDirection } from './table/dataTableHelpers';

export interface DataTableProps<T> {
  caption: string;
  captionSubtitle?: string;
  hideCaption?: boolean;
  columns: DataTableColumn<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
  initialSort?: { key: string; direction: SortDirection };
  onRowClick?: (row: T) => void;
  selectedRowKey?: string | null;
  emptyTitle?: string;
  emptyDescription?: string;
}

export function createBatchIdColumn<
  T extends { batch_id: string },
>(): DataTableColumn<T> {
  return {
    key: 'batch_id',
    header: 'Batch ID',
    isRowHeader: true,
    sortable: true,
    sortValue: (b) => b.batch_id,
    render: (b) => <span className="mono-code">{b.batch_id}</span>,
  };
}

function TableHeaderCell<T>({
  col,
  sortState,
  onSort,
}: Readonly<{
  col: DataTableColumn<T>;
  sortState: { key: string; direction: SortDirection } | null;
  onSort: (key: string) => void;
}>) {
  const isSorted = sortState?.key === col.key;
  const direction = sortState?.direction ?? 'asc';
  const ariaSort = resolveAriaSort(col.sortable, isSorted, direction);
  const alignClass = col.align === 'right' ? 'data-table-align-right' : undefined;

  return (
    <th scope="col" aria-sort={ariaSort} className={alignClass}>
      {col.sortable && col.sortValue ? (
        <button
          type="button"
          className="data-table-sort-btn"
          onClick={() => onSort(col.key)}
        >
          <span>{col.header}</span>
          {renderSortIcon(isSorted, direction)}
        </button>
      ) : (
        col.header
      )}
    </th>
  );
}

function TableDataRow<T>({
  row,
  columns,
  isSelected,
  onRowClick,
}: Readonly<{
  row: T;
  columns: DataTableColumn<T>[];
  isSelected: boolean;
  onRowClick?: (row: T) => void;
}>) {
  const rowClasses = [
    onRowClick ? 'data-table-row--clickable' : '',
    isSelected ? 'data-table-row--selected' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <tr
      className={rowClasses || undefined}
      onClick={onRowClick ? () => onRowClick(row) : undefined}
    >
      {columns.map((col) => {
        const cellClass = col.align === 'right' ? 'data-table-align-right' : undefined;
        if (col.isRowHeader) {
          return (
            <th key={col.key} scope="row" className={cellClass}>
              {col.render(row)}
            </th>
          );
        }
        return (
          <td key={col.key} className={cellClass}>
            {col.render(row)}
          </td>
        );
      })}
    </tr>
  );
}

export function DataTable<T>({
  caption,
  captionSubtitle,
  hideCaption = false,
  columns,
  rows,
  getRowKey,
  initialSort,
  onRowClick,
  selectedRowKey,
  emptyTitle = 'No matching records',
  emptyDescription = 'Adjust filters or select another scenario to display records.',
}: Readonly<DataTableProps<T>>) {
  const [sortState, setSortState] = useState(initialSort ?? null);

  const sortedRows = useMemo(() => {
    if (!sortState) return rows;
    const col = columns.find((c) => c.key === sortState.key);
    const accessor = col?.sortable ? col.sortValue : undefined;
    if (!accessor) return rows;
    return [...rows].sort((a, b) =>
      compareTableValues(accessor(a), accessor(b), sortState.direction)
    );
  }, [rows, columns, sortState]);

  const handleSort = (key: string) => {
    setSortState((prev) =>
      prev?.key === key
        ? { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: 'asc' }
    );
  };

  if (rows.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  return (
    <div className="data-table-wrapper" role="region" aria-label={caption}>
      <table className="data-table">
        <caption className={hideCaption ? 'sr-only' : 'data-table-caption'}>
          <span>{caption}</span>
          {captionSubtitle && !hideCaption ? (
            <span className="data-table-caption-sub">{captionSubtitle}</span>
          ) : null}
        </caption>
        <thead>
          <tr>
            {columns.map((col) => (
              <TableHeaderCell
                key={col.key}
                col={col}
                sortState={sortState}
                onSort={handleSort}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {sortedRows.map((row) => {
            const key = getRowKey(row);
            return (
              <TableDataRow
                key={key}
                row={row}
                columns={columns}
                isSelected={selectedRowKey === key}
                onRowClick={onRowClick}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
