import { createClient } from "@supabase/supabase-js";
import { dictionaryTranslationWorkerFetch } from "../lib/translation/dictionaryTranslationWorkerTransport";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const lang = /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$/;
async function main() {
  const [action, run, ...args] = process.argv.slice(2);
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    process.env.SUPABASE_SERVICE_KEY;
  if (
    process.env.DICTIONARY_BULK_CONTROL_ENABLED !== "true" ||
    !run ||
    !uuid.test(run) ||
    !url ||
    !key
  )
    throw Error("bulk_control_configuration");
  const client = createClient(url, key, {
    global: { fetch: dictionaryTranslationWorkerFetch },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  let name: string, params: Record<string, unknown>;
  if (action === "create" && args.length === 5) {
    const [dictionary, limitText, provider, languages, manifestSha] = args,
      limit = Number(limitText),
      list = languages.split(",");
    if (
      !uuid.test(dictionary) ||
      !/^[0-9a-f]{64}$/.test(manifestSha) ||
      !Number.isInteger(limit) ||
      limit < 10 ||
      limit > 20 ||
      provider !== "openai" ||
      list.length < 1 ||
      list.length > 10 ||
      list.some((x) => !lang.test(x))
    )
      throw Error("bulk_control_arguments");
    name = "dictionary_bulk_create_v1";
    params = {
      p_run: run,
      p_dictionary: dictionary,
      p_languages: list,
      p_provider: provider,
      p_limit: limit,
      p_manifest_sha256: manifestSha,
    };
  } else if (action === "cancel" && args.length === 0) {
    name = "dictionary_bulk_cancel_v1";
    params = { p_run: run };
  } else if (action === "status" && args.length === 0) {
    name = "dictionary_bulk_counts_v1";
    params = { p_run: run };
  } else if (
    action === "state" &&
    args.length === 1 &&
    ["paused", "running", "finished"].includes(args[0])
  ) {
    name = "dictionary_bulk_set_state_v1";
    params = { p_run: run, p_state: args[0] };
  } else throw Error("bulk_control_arguments");
  const { data, error } = await client.rpc(name, params);
  if (
    error ||
    (["state", "cancel"].includes(action) && data !== true) ||
    (action === "status" && !data)
  )
    throw Error("bulk_control_unconfirmed");
  console.log(
    JSON.stringify({
      event: "dictionary_bulk_control_complete",
      action,
      result: data,
    }),
  );
}
main().catch(() => {
  console.error(JSON.stringify({ event: "dictionary_bulk_control_failed" }));
  process.exitCode = 1;
});
