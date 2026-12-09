import {
  compareTableValues,
  renderSortIcon,
  resolveAriaSort,
  type DataTableColumn,
  type SortDirection,
} from './dataTableHelpers';

export interface SortState {
  key: string;
  direction: SortDirection;
}

function TableHeaderCell<T>({
  col,
  sortState,
  onSort,
}: Readonly<{
  col: DataTableColumn<T>;
  sortState: SortState | null;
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
          onClick={() => {
            onSort(col.key);
          }}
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
      onClick={
        onRowClick
          ? () => {
              onRowClick(row);
            }
          : undefined
      }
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

interface TableGridProps<T> {
  columns: DataTableColumn<T>[];
  sortedRows: T[];
  sortState: SortState | null;
  onSort: (key: string) => void;
  getRowKey: (row: T) => string;
  selectedRowKey?: string | null;
  onRowClick?: (row: T) => void;
}

interface DataTableContentProps<T> extends TableGridProps<T> {
  caption: string;
  captionSubtitle?: string;
  hideCaption: boolean;
}

function TableHeadAndBody<T>({
  columns,
  sortedRows,
  sortState,
  onSort,
  getRowKey,
  selectedRowKey,
  onRowClick,
}: Readonly<TableGridProps<T>>) {
  return (
    <>
      <thead>
        <tr>
          {columns.map((col) => (
            <TableHeaderCell
              key={col.key}
              col={col}
              sortState={sortState}
              onSort={onSort}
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
    </>
  );
}

export function DataTableContent<T>({
  caption,
  captionSubtitle,
  hideCaption,
  ...gridProps
}: Readonly<DataTableContentProps<T>>) {
  return (
    <div className="data-table-wrapper" role="region" aria-label={caption}>
      <table className="data-table">
        <caption className={hideCaption ? 'sr-only' : 'data-table-caption'}>
          <span>{caption}</span>
          {captionSubtitle && !hideCaption ? (
            <span className="data-table-caption-sub">{captionSubtitle}</span>
          ) : null}
        </caption>
        <TableHeadAndBody {...gridProps} />
      </table>
    </div>
  );
}

export function resolveNextSort(prev: SortState | null, key: string): SortState {
  if (prev?.key === key) {
    return { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { key, direction: 'asc' };
}

export function sortTableRows<T>(
  rows: T[],
  columns: DataTableColumn<T>[],
  sortState: SortState | null
): T[] {
  if (!sortState) return rows;
  const col = columns.find((c) => c.key === sortState.key);
  const accessor = col?.sortable ? col.sortValue : undefined;
  if (!accessor) return rows;
  return [...rows].sort((a, b) =>
    compareTableValues(accessor(a), accessor(b), sortState.direction)
  );
}

