import { isAudioFilmsWebClient } from "./audioFilmsClient";

export type ConnectAppearance = "pontix" | "audiofilms";

// Use the registered identity returned after redirect and scope validation.
export function connectAppearance(clientId: string, clientType: string): ConnectAppearance | undefined {
  if (clientType === "server_web_app" && isAudioFilmsWebClient(clientId)) return "audiofilms";
  if (clientType === "chrome_extension" && (clientId === "pontix_chrome" || clientId === "pontix_chrome_reader_test")) {
    return "pontix";
  }
}
