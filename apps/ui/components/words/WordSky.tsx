"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import { draw, nearest, type Star } from "./sky";
import type { WordPoint } from "./types";
import s from "./wordMap.module.css";

type Pointer = { clientX: number; clientY: number };

function hit(stars: Star[], canvas: HTMLCanvasElement, { clientX, clientY }: Pointer) {
  const box = canvas.getBoundingClientRect();
  const x = clientX - box.left;
  const y = clientY - box.top;
  if (x >= 0 && y >= 0 && x < box.width && y < box.height) return nearest(stars, x, y);
}

export function Sky({ points, topic, contour, onOpen }: { points: WordPoint[]; topic?: string; contour?: number[][]; onOpen: (id: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const hits = useRef<Star[]>([]);
  const pointer = useRef<Pointer>();
  const [hover, setHover] = useState<Star>();

  useLayoutEffect(() => {
    const canvas = ref.current!;
    const paint = () => {
      hits.current = draw(canvas, points, topic, contour);
      setHover(pointer.current && hit(hits.current, canvas, pointer.current));
    };
    const size = new ResizeObserver(paint);
    size.observe(canvas);

    const root = document.documentElement;
    const palette = canvas.closest("[data-account-palette]");
    const appearance = new MutationObserver(paint);
    appearance.observe(root, { attributeFilter: ["class", "data-account-palette"] });
    if (palette && palette !== root) {
      appearance.observe(palette, { attributeFilter: ["data-account-palette"] });
    }

    paint();
    return () => {
      size.disconnect();
      appearance.disconnect();
    };
  }, [points, topic, contour]);

  return (
    <div className={s.field} aria-hidden>
      <canvas
        ref={ref}
        style={{ cursor: hover ? "pointer" : "default" }}
        onPointerLeave={() => {
          pointer.current = undefined;
          setHover(undefined);
        }}
        onPointerMove={event => {
          if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
          const { clientX, clientY } = event;
          pointer.current = { clientX, clientY };
          setHover(hit(hits.current, event.currentTarget, event));
        }}
        onClick={event => {
          const star = hit(hits.current, event.currentTarget, event);
          if (star) onOpen(star.id);
        }}
      />
      {hover && <span className={s.ring} style={{ left: hover.x, top: hover.y }} />}
    </div>
  );
}
