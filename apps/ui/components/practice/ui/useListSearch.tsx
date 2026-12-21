"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { IconAction } from "./IconAction";
import { SearchField } from "./SearchField";
import s from "./listSearch.module.css";

/** Keep the toggle in the action row and reveal the field immediately below it. */
export function useListSearch({ label, placeholder = label, clear, value, onChange, enabled = true, collapsible = true, compact = false }: {
  label: string;
  placeholder?: string;
  clear: string;
  value: string;
  onChange: (value: string) => void;
  enabled?: boolean;
  collapsible?: boolean;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const expanded = enabled && (open || !collapsible);
  function close() {
    setOpen(false);
    onChange("");
    trigger.current?.focus({preventScroll:true});
  }
  useEffect(() => {
    if (expanded && collapsible) input.current?.focus();
  }, [expanded, collapsible]);

  const toggle = enabled && collapsible && (
    <IconAction ref={trigger} label={label} title={label} className={s.toggle}
      aria-expanded={expanded} aria-controls={id} onClick={() => expanded ? close() : setOpen(true)}>
      <Search size={18} aria-hidden />
    </IconAction>
  );

  const field = enabled && (
    <div id={id} className={s.reveal} data-open={expanded || undefined} aria-hidden={!expanded}
      ref={node => {node?.toggleAttribute("inert", !expanded);}}
      onKeyDown={event => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing && (collapsible || value)) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}>
      <div>
        <SearchField className={compact ? `${s.field} ${s.compact}` : s.field}>
          <input ref={input} type="search" maxLength={200} aria-label={label}
            placeholder={placeholder} value={value} onChange={event => onChange(event.target.value)} />
          {value && <IconAction label={clear} className={s.clear}
            onClick={() => {onChange(""); input.current?.focus();}}><X size={16} aria-hidden /></IconAction>}
        </SearchField>
      </div>
    </div>
  );
  return {toggle, field};
}
