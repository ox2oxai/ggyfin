export const DEFAULT_PAGE_SIZE = 15;
export const MAX_PAGE_SIZE = 50;

export interface PaginationParams {
  page: number;
  pageSize: number;
  from: number;
  to: number;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasMore: boolean;
}

/**
 * Parses and clamps page/pageSize query values into a Supabase-compatible [from, to] range.
 */
export function parsePaginationQuery(
  rawPage?: string | number | null,
  rawPageSize?: string | number | null,
  defaultPageSize = DEFAULT_PAGE_SIZE,
  maxPageSize = MAX_PAGE_SIZE
): PaginationParams {
  const parsedPage = Number.parseInt(String(rawPage ?? '1'), 10);
  const parsedSize = Number.parseInt(String(rawPageSize ?? defaultPageSize), 10);

  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  const clampedDefault = Math.min(Math.max(1, defaultPageSize), maxPageSize);
  const pageSize =
    Number.isFinite(parsedSize) && parsedSize >= 1
      ? Math.min(parsedSize, maxPageSize)
      : clampedDefault;

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  return { page, pageSize, from, to };
}

export function buildPaginationMeta(
  page: number,
  pageSize: number,
  totalCount: number
): PaginationMeta {
  const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  const safePageSize = Number.isFinite(pageSize) && pageSize >= 1 ? Math.floor(pageSize) : 1;
  const safeTotal = Number.isFinite(totalCount) ? Math.max(0, totalCount) : 0;
  const totalPages = Math.max(1, Math.ceil(safeTotal / safePageSize));
  const hasMore = safePage * safePageSize < safeTotal;

  return {
    page: safePage,
    pageSize: safePageSize,
    totalCount: safeTotal,
    totalPages,
    hasMore
  };
}
