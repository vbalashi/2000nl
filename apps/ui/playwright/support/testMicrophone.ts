import type { Page } from "@playwright/test";

/** Supply an audio input without asking for access to a physical microphone. */
export async function installTestMicrophone(page: Page) {
  await page.addInitScript(() => {
    let source: MediaStream | undefined;
    MediaDevices.prototype.getUserMedia = async () => {
      if (!source) {
        const context = new AudioContext();
        const oscillator = context.createOscillator();
        const destination = context.createMediaStreamDestination();
        oscillator.connect(destination);
        oscillator.start();
        void context.resume();
        source = destination.stream;
        window.addEventListener("pagehide", () => { void context.close(); }, { once: true });
      }
      return source.clone();
    };
  });
}
