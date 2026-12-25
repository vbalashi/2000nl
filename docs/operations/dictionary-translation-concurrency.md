# Dictionary translation concurrency

The worker reads `DICTIONARY_TRANSLATION_WORKER_CONCURRENCY` at startup. The
default is 2. A worker accepts integer values from 2 through 20. PostgreSQL
applies a separate global cap across all worker processes, also 2 by default.
At most one speculative job runs, and visible requests keep priority.

For an installation that has migration 461, set the worker environment to the
chosen value and set the matching cap as database owner. For example, to make
ten concurrent jobs available, use `DICTIONARY_TRANSLATION_WORKER_CONCURRENCY=10`
and configure the claim function:

```sql
ALTER FUNCTION public.claim_dictionary_translation_job_v1()
  SET dilum.dictionary_translation_concurrency TO '10';
```

Restart the worker after changing its environment. Verify queue wait time and
provider errors under load. For rollback, reset the database setting and restore
the worker variable to 2. Existing claims finish under their existing leases.

```sql
ALTER FUNCTION public.claim_dictionary_translation_job_v1()
  RESET dilum.dictionary_translation_concurrency;
```

## Choose the dictionary backend

Keep `TRANSLATION_PROVIDER=openai` and `DICTIONARY_TRANSLATION_PROFILE=luna6`.
Set the same server environment on the UI and worker. Drain pending work before
changing the backend, then recreate both services with the same image so they
read the new environment. Jobs with a different provider revision are stale.

* `DICTIONARY_TRANSLATION_BACKEND=azure` (default) keeps the existing profile
  endpoint, credentials, deployment model and cache fingerprint.
* `DICTIONARY_TRANSLATION_BACKEND=openai` requires a dedicated
  `DICTIONARY_OPENAI_API_KEY` and `DICTIONARY_OPENAI_MODEL`. Choose a direct
  Chat Completions model compatible with the profile's reasoning and response
  settings. The direct path uses api.openai.com and no fallback. It ignores
  Azure and generic OpenAI URLs, keys and models. The legacy profile does not
  support this mode.

The model and backend affect dictionary job and cache identity. Changing a key
alone does not. Previously stored translations may need regeneration after a
switch. Generic phrase translation keeps its own configuration.
