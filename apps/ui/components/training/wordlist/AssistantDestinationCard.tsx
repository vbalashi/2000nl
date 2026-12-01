import React from "react";
import { ChevronRight, type LucideIcon } from "lucide-react";
import s from "./personalCardAssistant.module.css";

type Props = {
  icon: LucideIcon;
  title: string;
  action: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
};

export function AssistantDestinationCard({ icon: Icon, title, action, onClick, disabled, pressed }: Props) {
  return (
    <button className={s.destinationCard} type="button" aria-label={action + " · " + title}
      onClick={onClick} disabled={disabled} aria-pressed={pressed}>
      <span className={s.destinationIcon}><Icon size={21} aria-hidden="true" /></span>
      <span className={s.destinationText}><strong>{title}</strong><small>{action}</small></span>
      <ChevronRight size={18} aria-hidden="true" />
    </button>
  );
}
