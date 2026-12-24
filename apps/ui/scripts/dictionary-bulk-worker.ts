import { runBulkWorker } from "../lib/translation/bulkTranslationWorkerMain";
const controller = new AbortController();
const stop = () => controller.abort();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
runBulkWorker(controller.signal)
  .then((result) => {
    if (result === "error") process.exitCode = 1;
  })
  .catch(() => {
    console.error(JSON.stringify({ event: "dictionary_bulk_start_failed" }));
    process.exitCode = 1;
  })
  .finally(() => {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  });
