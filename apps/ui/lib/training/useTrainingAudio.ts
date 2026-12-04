import { useCallback, useEffect, useRef } from "react";

// 10 ms of silence. Start the same player during the gesture so its next source
// can play after the card's audio request resolves.
const silence = "data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";

export function useTrainingAudio() {
  const player = useRef<HTMLAudioElement | null>(null);
  const activated = useRef(false);
  useEffect(() => () => { player.current?.pause(); }, []);

  const unlockAudio = useCallback(() => {
    if (activated.current) return;
    const audio = player.current ??= new Audio(silence);
    if (!audio.paused) return;
    audio.src = silence;
    void audio.play().then(() => { activated.current = true; }).catch(() => {
      // The next user gesture can retry if the browser declined playback.
    });
  }, []);

  const playAudio = useCallback(async (audioUrl?: string, wordLabel?: string) => {
    if (!audioUrl) {
      console.error("[Audio] Missing audio URL for:", wordLabel);
      return false;
    }

    try {
      const audio = player.current ??= new Audio(audioUrl);
      if (audio.getAttribute("src") === audioUrl) audio.currentTime = 0;
      else audio.src = audioUrl;
      await audio.play();
      activated.current = true;
      return true;
    } catch (err) {
      console.error("[Audio] Audio playback failed:", err);
      return false;
    }
  }, []);

  return { playAudio, unlockAudio };
}
