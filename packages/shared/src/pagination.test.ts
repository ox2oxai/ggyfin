import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parsePaginationQuery,
  buildPaginationMeta
} from './pagination.js';

describe('Incremental Pagination Helper', () => {
  it('defaults to page 1 and 15 records per page', () => {
    const res = parsePaginationQuery(null, null);
    assert.equal(res.page, 1);
    assert.equal(res.pageSize, DEFAULT_PAGE_SIZE);
    assert.equal(res.from, 0);
    assert.equal(res.to, 14);
  });

  it('computes accurate [from, to] ranges for subsequent pages and clamps max pageSize', () => {
    const page2 = parsePaginationQuery('2', '15');
    assert.deepEqual(page2, { page: 2, pageSize: 15, from: 15, to: 29 });

    const clamped = parsePaginationQuery('0', '9999');
    assert.equal(clamped.page, 1);
    assert.equal(clamped.pageSize, MAX_PAGE_SIZE);
    assert.equal(clamped.from, 0);
    assert.equal(clamped.to, MAX_PAGE_SIZE - 1);
  });

  it('builds pagination metadata with totalPages and hasMore accurately', () => {
    const m1 = buildPaginationMeta(1, 15, 32);
    assert.deepEqual(m1, {
      page: 1,
      pageSize: 15,
      totalCount: 32,
      totalPages: 3,
      hasMore: true
    });

    const m3 = buildPaginationMeta(3, 15, 32);
    assert.deepEqual(m3, {
      page: 3,
      pageSize: 15,
      totalCount: 32,
      totalPages: 3,
      hasMore: false
    });
  });
});
