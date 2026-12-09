import { useMemo, useState } from 'react';
import { EmptyState } from './EmptyState';
import type { DataTableColumn, SortDirection } from './table/dataTableHelpers';
import {
  DataTableContent,
  resolveNextSort,
  sortTableRows,
} from './table/dataTableParts';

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

  const sortedRows = useMemo(
    () => sortTableRows(rows, columns, sortState),
    [rows, columns, sortState]
  );

  const handleSort = (key: string) => {
    setSortState((prev) => resolveNextSort(prev, key));
  };

  if (rows.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  return (
    <DataTableContent
      caption={caption}
      captionSubtitle={captionSubtitle}
      hideCaption={hideCaption}
      columns={columns}
      sortedRows={sortedRows}
      sortState={sortState}
      onSort={handleSort}
      getRowKey={getRowKey}
      selectedRowKey={selectedRowKey}
      onRowClick={onRowClick}
    />
  );
}
