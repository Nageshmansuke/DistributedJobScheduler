export type PageQuery = {
  page: number;
  pageSize: number;
};

export type Page<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
};

export function paginationArgs(query: PageQuery): { skip: number; take: number } {
  return {
    skip: (query.page - 1) * query.pageSize,
    take: query.pageSize,
  };
}

export function toPage<T>(items: T[], total: number, query: PageQuery): Page<T> {
  return {
    items,
    page: query.page,
    pageSize: query.pageSize,
    total,
  };
}
