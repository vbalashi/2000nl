import React from "react";
import s from "./progressThread.module.css";

type Props = {
  completed: number;
  total: number;
  label: string;
  maxDots?: number;
  animated?: boolean;
  initialCompleted?: number;
};

/** Overview progress counts completed items. The active session instead marks the current item. */
export function ProgressThread({ completed, total, label, maxDots = 15, animated = true, initialCompleted = completed }: Props) {
  if (total <= 0) return null;
  const count = Math.max(0, Math.min(completed, total));
  const exact = total <= maxDots;
  const position = (value: number) => {
    if (!exact) return value / total;
    if (total === 1) return 0.5;
    return Math.max(0, value - 1) / (total - 1);
  };
  const style = {
    "--position": position(count) * 100 + "%",
    "--start": position(Math.max(0, Math.min(initialCompleted, count))) * 100 + "%",
  } as React.CSSProperties;

  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={count}
      className={s.track} style={style} data-animated={animated}>
      {total > 1 && <span className={s.fill} />}
      {exact && Array.from({ length: total }, (_, i) => (
        <span key={i} className={s.dot} data-completed={i < count} style={{ insetInlineStart: position(i + 1) * 100 + "%" }} />
      ))}
      {count > 0 && <span className={s.bead} />}
    </div>
  );
}
