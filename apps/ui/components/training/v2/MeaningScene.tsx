"use client";
import React from "react";
import type { IllustrationScene } from "../../../../../packages/shared/types/platformV2";
import styles from "./illustration.module.css";

export function MeaningScene({ scene }: { scene: IllustrationScene }) {
  const [failed, setFailed] = React.useState<string>();
  if (failed === scene.src) return null;
  return (
    <figure className={styles.scene}>
      {/* Assets are already sized, approved local files. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={scene.src} alt="" width={320} height={320}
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
