import { withPlatformRequestTimeout } from "./platformFetchWithTimeout";
import { platformV2AuthenticatedJsonHeaders } from "./platformV2Http";

type ActionRequest = (headers: HeadersInit, signal: AbortSignal) => Promise<Response>;

export async function readTrainingActionReceipt<T>(
  userId: string | undefined,
  submit: ActionRequest,
  reconcile: ActionRequest,
  read: (response: Response) => Promise<T>,
) {
  const authentication = platformV2AuthenticatedJsonHeaders(userId);
  const attempt = (send: ActionRequest) => withPlatformRequestTimeout(async signal => {
    const headers = await authentication;
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    const response = await send(headers, signal);
    const payload = await read(response);
    return { response, payload };
  });

  try {
    return await attempt(submit);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!(error instanceof TypeError) && message !== "Failed to fetch" && message !== "platform_request_timeout") throw error;
    return attempt(reconcile);
  }
}
