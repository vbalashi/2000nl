// Separate registrations keep the HTTPS application secret off local previews.
export function isAudioFilmsWebClient(id: string | null | undefined) {
  return id === "audiofilms_server" || id === "audiofilms_web";
}
