import type { ReactNode } from 'react';
import { SortAscIcon, SortDescIcon, SortNeutralIcon } from '../Icons';

export type SortDirection = 'asc' | 'desc';
export type SortScalar = string | number | null | undefined;

export interface DataTableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  sortable?: boolean;
  sortValue?: (row: T) => SortScalar;
  align?: 'left' | 'right';
  isRowHeader?: boolean;
}

function compareMissingValues(
  a: SortScalar,
  b: SortScalar
): number | null {
  const aMissing = a === null || a === undefined;
  const bMissing = b === null || b === undefined;
  if (!aMissing && !bMissing) return null;
  if (aMissing && bMissing) return 0;
  return aMissing ? 1 : -1;
}

export function compareTableValues(
  a: SortScalar,
  b: SortScalar,
  direction: SortDirection
): number {
  const missingCmp = compareMissingValues(a, b);
  if (missingCmp !== null) {
    return missingCmp;
  }
  const cmp =
    typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a).localeCompare(String(b), undefined, {
          numeric: true,
          sensitivity: 'base',
        });
  return direction === 'asc' ? cmp : -cmp;
}

export function resolveAriaSort(
  sortable: boolean | undefined,
  isSorted: boolean,
  direction: SortDirection
): 'ascending' | 'descending' | 'none' | undefined {
  if (!sortable) return undefined;
  if (!isSorted) return 'none';
  return direction === 'asc' ? 'ascending' : 'descending';
}

export function renderSortIcon(
  isSorted: boolean,
  direction: SortDirection
): ReactNode {
  if (!isSorted) return <SortNeutralIcon />;
  return direction === 'asc' ? <SortAscIcon /> : <SortDescIcon />;
}

