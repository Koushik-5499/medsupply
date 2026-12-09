import { useMemo, useState, type ReactNode } from 'react';
import { EmptyState } from './EmptyState';
import { SortAscIcon, SortDescIcon, SortNeutralIcon } from './Icons';

export type SortDirection = 'asc' | 'desc';

type SortScalar = string | number | null | undefined;

export interface DataTableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  sortable?: boolean;
  sortValue?: (row: T) => SortScalar;
  align?: 'left' | 'right';
  isRowHeader?: boolean;
}

export interface DataTableProps<T> {
  caption: string;
  captionSubtitle?: string;
  hideCaption?: boolean;
  columns: DataTableColumn<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
  initialSort?: {
    key: string;
    direction: SortDirection;
  };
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

function compareValues(
  a: string | number | null | undefined,
  b: string | number | null | undefined,
  direction: SortDirection
): number {
  const aMissing = a === null || a === undefined;
  const bMissing = b === null || b === undefined;
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;

  let cmp = 0;
  if (typeof a === 'number' && typeof b === 'number') {
    cmp = a - b;
  } else {
    cmp = String(a).localeCompare(String(b), undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  }
  return direction === 'asc' ? cmp : -cmp;
}

function resolveAriaSort(
  sortable: boolean | undefined,
  isSorted: boolean,
  direction: SortDirection
): 'ascending' | 'descending' | 'none' | undefined {
  if (!sortable) return undefined;
  if (!isSorted) return 'none';
  return direction === 'asc' ? 'ascending' : 'descending';
}

function renderSortIcon(isSorted: boolean, direction: SortDirection): ReactNode {
  if (!isSorted) return <SortNeutralIcon />;
  return direction === 'asc' ? <SortAscIcon /> : <SortDescIcon />;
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
}: DataTableProps<T>) {
  const [sortState, setSortState] = useState<{
    key: string;
    direction: SortDirection;
  } | null>(initialSort ?? null);

  const sortedRows = useMemo(() => {
    if (!sortState) return rows;
    const col = columns.find((c) => c.key === sortState.key);
    if (!col || !col.sortable || !col.sortValue) return rows;

    const accessor = col.sortValue;
    return [...rows].sort((left, right) =>
      compareValues(accessor(left), accessor(right), sortState.direction)
    );
  }, [rows, columns, sortState]);

  const handleSort = (key: string) => {
    setSortState((prev) => {
      if (prev && prev.key === key) {
        return {
          key,
          direction: prev.direction === 'asc' ? 'desc' : 'asc',
        };
      }
      return { key, direction: 'asc' };
    });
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
            {columns.map((col) => {
              const isSorted = sortState?.key === col.key;
              const direction = sortState?.direction ?? 'asc';
              const ariaSort = resolveAriaSort(col.sortable, isSorted, direction);

              return (
                <th
                  key={col.key}
                  scope="col"
                  aria-sort={ariaSort}
                  className={
                    col.align === 'right' ? 'data-table-align-right' : undefined
                  }
                >
                  {col.sortable && col.sortValue ? (
                    <button
                      type="button"
                      className="data-table-sort-btn"
                      onClick={() => handleSort(col.key)}
                    >
                      <span>{col.header}</span>
                      {renderSortIcon(isSorted, direction)}
                    </button>
                  ) : (
                    col.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sortedRows.map((row) => {
            const rowKey = getRowKey(row);
            const isSelected = selectedRowKey === rowKey;
            const rowClasses = [
              onRowClick ? 'data-table-row--clickable' : '',
              isSelected ? 'data-table-row--selected' : '',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <tr
                key={rowKey}
                className={rowClasses || undefined}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
              >
                {columns.map((col) => {
                  const cellClass =
                    col.align === 'right' ? 'data-table-align-right' : undefined;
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
          })}
        </tbody>
      </table>
    </div>
  );
}
