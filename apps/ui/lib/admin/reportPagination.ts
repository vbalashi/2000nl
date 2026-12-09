export const reportPageSize = 25;

export function parseReportPage(params: URLSearchParams) {
  const page = Number(params.get("page") || 1);
  return Number.isInteger(page) && page >= 1 && page <= 10000 ? page : null;
}

export function reportPage<T>(rows: T[], page: number) {
  return { items: rows.slice(0, reportPageSize), hasNext: rows.length > reportPageSize, page };
}
