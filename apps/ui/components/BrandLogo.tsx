import React from "react";

type Props = {
  as?: "p" | "span";
  className?: string;
  accentClassName?: string;
};

export function BrandLogo({
  as: Tag = "p",
  className = "truncate text-2xl min-[360px]:text-3xl md:text-[36px] leading-none font-black tracking-tight text-slate-900 dark:text-white opacity-75 dark:opacity-80",
  accentClassName = "text-blue-600 dark:text-blue-400",
}: Props) {
  return (
    <Tag className={className} aria-label="2000nl">
      <span className="whitespace-nowrap" dir="ltr">
        2000<span className={accentClassName}>nl</span>
      </span>
    </Tag>
  );
}
