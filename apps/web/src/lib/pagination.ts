import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  PaginationMeta,
  PaginationParams,
  parsePaginationQuery,
  buildPaginationMeta
} from '@nbfc/shared';
import { escapePostgrestLike } from './server-auth';

export type { PaginationMeta, PaginationParams };
export { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, buildPaginationMeta };

export function parsePaginationParams(
  request: Request,
  defaultPageSize = DEFAULT_PAGE_SIZE,
  maxPageSize = MAX_PAGE_SIZE
): PaginationParams & { search: string; searchLike: string } {
  const { searchParams } = new URL(request.url);
  const paging = parsePaginationQuery(
    searchParams.get('page'),
    searchParams.get('pageSize') || searchParams.get('limit'),
    defaultPageSize,
    maxPageSize
  );
  const rawSearch = (searchParams.get('search') || searchParams.get('q') || '').trim().slice(0, 80);
  const cleanSearch = rawSearch.replace(/[,()]/g, ' ').trim();
  const searchLike = cleanSearch ? escapePostgrestLike(cleanSearch) : '';

  return {
    ...paging,
    search: cleanSearch,
    searchLike
  };
}
