import { registerBulkChunk } from "../lib/translation/bulkTranslationRegister";
const controller = new AbortController();
const stop = () => controller.abort();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
registerBulkChunk(process.argv.slice(2), controller.signal)
  .then((result) => {
    console.log(
      JSON.stringify({
        event: "dictionary_bulk_registration_stopped",
        ...result,
      }),
    );
    if (!result.ok) process.exitCode = 1;
  })
  .catch(() => {
    console.error(
      JSON.stringify({ event: "dictionary_bulk_registration_failed" }),
    );
    process.exitCode = 1;
  })
  .finally(() => {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  });
