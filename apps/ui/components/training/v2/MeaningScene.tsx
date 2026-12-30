"use client";
import React from "react";
import type { PlatformV2SenseContentNode } from "@/lib/platform/projections/platformV2SenseContent";
import type { IllustrationScene } from "../../../../../packages/shared/types/platformV2";
import styles from "./illustration.module.css";

// A hidden answer, example or headword cannot stand in for the visible definition.
export function MeaningScene({ scene, visibleDefinition }: {
  scene: IllustrationScene;
  visibleDefinition: Pick<PlatformV2SenseContentNode, "kind" | "text"> | null | undefined;
}) {
  if (scene.status !== "accept" && (scene.status !== "context" ||
      visibleDefinition?.kind !== "definition" || !visibleDefinition.text.trim())) return null;
  return <SceneImage scene={scene}/>;
}

function SceneImage({ scene }: { scene: IllustrationScene }) {
  const [decoded, setDecoded] = React.useState<string>();
  const [failed, setFailed] = React.useState<string>();
  const image = React.useRef<HTMLImageElement>(null);
  React.useEffect(() => {
    const node = image.current;
    if (!node) return;
    let active = true;
    async function reveal() {
      if (!node?.naturalWidth) return;
      try {
        await node.decode?.();
      } catch {
        // A browser can reject decode() for a displayable image.
        if (!node.naturalWidth) return;
      }
      if (active) setDecoded(scene.src);
    }
    // A cached image may already be complete before hydration.
    if (node.complete) void reveal();
    else node.addEventListener("load", reveal);
    return () => { active = false; node.removeEventListener("load", reveal); };
  }, [scene.src]);
  if (failed === scene.src) return null;
  return (
    <figure className={styles.scene} data-decoded={decoded === scene.src}>
      {/* Assets are already sized, approved local files. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={image} decoding="async" src={scene.src} alt="" width={320} height={320}
        onError={() => setFailed(scene.src)} />
      {scene.provider === "word-atlas" && (
        <figcaption>
          <a href={scene.source} target="_blank" rel="noreferrer">{scene.credit}</a>
          {" · "}<a href={scene.license} target="_blank" rel="noreferrer">CC BY 4.0</a>
          {" · "}{scene.changes}
        </figcaption>
      )}
    </figure>
  );
}
