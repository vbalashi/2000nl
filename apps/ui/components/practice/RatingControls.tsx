"use client";
import React,{useLayoutEffect,useRef,useState} from "react";
import {getTrainingRatingLabels,ratingHotkeys} from "@/components/training/trainingHotkeys";
import {TrainingShortcutLabel,useTrainingShortcut} from "@/components/training/TrainingShortcutContext";
import {getUiMessages} from "@/lib/uiMessages";
import type {OnboardingLanguage} from "@/lib/onboardingI18n";
import s from "./ratingControls.module.css";
export type Rating="Again"|"Hard"|"Good"|"Easy";
export type RatingOption={rating:Rating;label:string};
/** `options` lets a runtime owner supply its own labels/subset; defaults to the four interface-language ratings. */
export function RatingControls({language="en",ink="tonal",marker="left",layout="auto",height=28,compact=false,onRate,disabled=false,options,firstRef,label,trainingShortcuts=false}:{disabled?:boolean;language?:OnboardingLanguage;ink?:"tonal"|"neutral";marker?:"left"|"bottom";layout?:"auto"|"two";height?:28|34|46|"adaptive";compact?:boolean;onRate:(rating:Rating)=>void;options?:RatingOption[];firstRef?:React.Ref<HTMLButtonElement>;label?:string;trainingShortcuts?:boolean}){
 const defaults=getTrainingRatingLabels(language);
 const items=options??(Object.entries(defaults) as [Rating,string][]).map(([rating,text])=>({rating,label:text}));
 const ref=useRef<HTMLDivElement>(null),measure=useRef<HTMLDivElement>(null);
 const [columns,setColumns]=useState(4);
 const labelKey=items.map(item=>item.label).join("|");
 useLayoutEffect(()=>{
  const root=ref.current,probe=measure.current;if(!root||!probe)return;
  const update=()=>{const labelWidth=Math.max(...Array.from(probe.children).map(el=>el.getBoundingClientRect().width));setColumns(root.clientWidth>=items.length*(labelWidth+32)+(items.length-1)*8?items.length:2);};
  const observer=new ResizeObserver(update);observer.observe(root);observer.observe(probe);update();
  return ()=>observer.disconnect();
 },[labelKey,items.length,height]);
 const displayedColumns=layout==="two"?2:Math.min(columns,items.length);
 const displayedHeight=height==="adaptive"?(displayedColumns===2&&items.length>2?28:46):height;
 return <div ref={ref} role="group" className={s.ratings} data-compact={compact || undefined} data-training-ratings={trainingShortcuts || undefined} data-ink={ink} data-marker={marker} data-columns={displayedColumns} style={{"--rating-height":`${displayedHeight}px`} as React.CSSProperties} aria-label={label??getUiMessages(language).trainingSession.rate} lang={language}>
  <div ref={measure} className={s.measure} aria-hidden="true">{items.map(item=><span key={item.rating}>{item.label}</span>)}</div>
  {items.map((item, index) => <RatingButton key={item.rating} item={item}
    buttonRef={index === 0 ? firstRef : undefined} disabled={disabled}
    onRate={onRate} trainingShortcuts={trainingShortcuts} />)}
 </div>;
}

/** The appearance of a grade in settings, where the key binding is the action. */
export function RatingPreview({rating, label}: RatingOption) {
  return <span className={`${s.ratingFace} ${s.ratingTarget} ${s.ratingPreview}`} data-rating={rating} data-rating-preview>
    {label}
  </span>;
}

function RatingButton({item, buttonRef, disabled, onRate, trainingShortcuts}: {
  item: RatingOption;
  buttonRef?: React.Ref<HTMLButtonElement>;
  disabled: boolean;
  onRate: (rating: Rating) => void;
  trainingShortcuts: boolean;
}) {
  const shortcut = useTrainingShortcut(trainingShortcuts ? ratingHotkeys[item.rating] : undefined);
  return (
    <button type="button" ref={buttonRef} disabled={disabled} className={s.ratingTarget} data-rating={item.rating}
      data-training-press={trainingShortcuts ? ratingHotkeys[item.rating] : undefined}
      aria-keyshortcuts={shortcut.aria} onClick={() => onRate(item.rating)}>
      <span className={s.ratingFace}>
        {shortcut.badge ? <TrainingShortcutLabel label={item.label} badge={shortcut.badge} /> : item.label}
      </span>
    </button>
  );
}
