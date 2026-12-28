import "server-only";

const services = ["2000nl", "pontix", "pontix_test", "audiofilms", "dictionary_worker", "other"];
const operations = ["translate", "lookup", "dictionary", "draft", "article", "assistant",
  "reader_discussion", "clarify_selection", "caption_discussion", "dictionary_job"];
const clients = ["2000nl", "pontix_chrome", "pontix_chrome_reader_test", "audiofilms_server",
  "audiofilms_web", "audiofilms_chrome", "other", "dictionary_worker"];
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

export function usageFilters(request: Request) {
  const params = new URL(request.url).searchParams;
  for (const key of params.keys()) {
    if (!["days", "service", "operation", "page"].includes(key) || params.getAll(key).length !== 1) return null;
  }
  const days = params.get("days") ?? "7";
  const page = params.get("page") ?? "1";
  const service = params.get("service");
  const operation = params.get("operation");
  // Keep the account selector out of URLs and request-line logs.
  const account = request.headers.get("x-admin-account-id");
  if (!["1", "7", "30"].includes(days) || !/^[1-9]\d{0,5}$/.test(page) || Number(page) > 100000 ||
      (service !== null && !services.includes(service)) || (operation !== null && !operations.includes(operation)) ||
      (account !== null && !uuid.test(account))) return null;
  return { p_days: Number(days), p_service: service, p_operation: operation, p_account: account, p_page: Number(page) };
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid model usage report");
}

function record(value: unknown) {
  check(value && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}

function count(value: unknown) {
  check(typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
  return value;
}
const optional = (value: unknown) => value === null ? null : count(value);

function metrics(row: Record<string, unknown>) {
  return {
    calls: count(row.calls), failed: count(row.failed), missing: count(row.missing),
    tokens_in: optional(row.tokens_in), tokens_out: optional(row.tokens_out), chars: optional(row.chars),
  };
}

function requestMetrics(row: Record<string, unknown>) {
  return {
    ...metrics(row), requests: count(row.requests), cached: count(row.cached),
    pending: count(row.pending), avg_ms: optional(row.avg_ms),
  };
}

function groups(data: unknown, limit: number, valid: (key: string) => boolean) {
  check(Array.isArray(data) && data.length <= limit);
  return data.map((item) => {
    const row = record(item);
    check(typeof row.key === "string" && valid(row.key));
    return { key: row.key, ...requestMetrics(row) };
  });
}

// Never pass through provider payloads, extra RPC fields or raw database errors.
export function projectUsage(data: unknown, account: string | null) {
  const report = record(data);
  const { since, until, models } = report;
  check(typeof since === "string" && typeof until === "string" && Date.parse(since) < Date.parse(until));
  check(Array.isArray(models) && models.length <= 100);
  return {
    since, until, total: requestMetrics(record(report.total)), accountCount: count(report.accountCount),
    accounts: groups(report.accounts, 25, key => uuid.test(key) && (!account || key === account.toLowerCase())),
    services: groups(report.services, services.length, key => services.includes(key)),
    operations: groups(report.operations, operations.length, key => operations.includes(key)),
    clients: groups(report.clients, clients.length, key => clients.includes(key)),
    hours: groups(report.hours, 721, key => /^\d{4}-\d{2}-\d{2}T\d{2}:00:00Z$/.test(key) && Number.isFinite(Date.parse(key))),
    modelCount: count(report.modelCount),
    models: models.map(item => {
      const row = record(item);
      const { provider, model } = row;
      check(typeof provider === "string" && ["openai", "azure_openai", "gemini", "deepl"].includes(provider));
      check(model === null || (typeof model === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(model)));
      return { provider, model, ...metrics(row), cached_in: optional(row.cached_in), reasoning: optional(row.reasoning),
        cached_reports: count(row.cached_reports), character_reports: count(row.character_reports) };
    }),
  };
}
