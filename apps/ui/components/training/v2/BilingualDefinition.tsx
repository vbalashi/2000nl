"use client";
import { startsAtNavigationEdge } from "@/components/training/navigationEdge";
import React from "react";
import {ArticleContentNode} from "@/components/practice/article/ArticleContent";
import styles from "./bilingualDefinition.module.css";
type Props = React.ComponentProps<typeof ArticleContentNode>;
export function BilingualDefinition({node, interfaceLanguage, contentLanguage, translationLanguage, translated, onChange, enabled, motion}: {
 node:Props["node"]; interfaceLanguage:Props["interfaceLanguage"]; contentLanguage:string; translationLanguage:string;
 translated:boolean; onChange:(value:boolean)=>void; enabled:boolean; motion:boolean;
}) {
 const root=React.useRef<HTMLDivElement>(null);
 const gesture=React.useRef<{x:number;y:number;axis?:"x"|"y";dx:number}|null>(null);
 React.useLayoutEffect(()=>{
  const element=root.current;if(!element)return;
  const paragraphs=Array.from(element.querySelectorAll<HTMLParagraphElement>("[data-definition-version] p"));if(paragraphs.length!==2)return;
  let lastGeometry="";
  const fit=()=>{
   paragraphs.forEach(p=>{p.style.fontSize=""});
   const heights=paragraphs.map(p=>p.getBoundingClientRect().height);
   const long=heights[0]>heights[1]?paragraphs[0]:paragraphs[1];
   const computed=getComputedStyle(long),base=parseFloat(computed.fontSize),line=parseFloat(computed.lineHeight);
   if(!base||!line||Math.abs(heights[0]-heights[1])<=2*line)return;
   let low=base*.85,high=base;
   for(let i=0;i<8;i++){const mid=(low+high)/2;long.style.fontSize=`${mid}px`;if(long.getBoundingClientRect().height>Math.min(...heights)+2*line)high=mid;else low=mid}
   long.style.fontSize=`${low}px`;
  };
  const geometry=()=>[element,...paragraphs].map(p=>{const r=p.getBoundingClientRect();return `${r.width}:${r.height}`}).join("|");
  const measure=()=>{fit();lastGeometry=geometry()};
  const observer=typeof ResizeObserver==="undefined"?null:new ResizeObserver(()=>{if(geometry()!==lastGeometry)measure()});
  observer?.observe(element);paragraphs.forEach(p=>observer?.observe(p));
  window.addEventListener("resize",measure);measure();let mounted=true;document.fonts?.ready.then(()=>{if(mounted)measure()});
  return()=>{mounted=false;observer?.disconnect();window.removeEventListener("resize",measure)};
 },[node.text,node.translation,contentLanguage,translationLanguage]);
 const start:React.TouchEventHandler<HTMLDivElement>=event=>{
  gesture.current=null;if(!enabled||event.touches.length!==1||(event.target as Element).closest("button,a,input,select,textarea"))return;
  const t=event.touches[0];if(startsAtNavigationEdge(t.clientX))return;
  gesture.current={x:t.clientX,y:t.clientY,dx:0};
 };
 const move:React.TouchEventHandler<HTMLDivElement>=event=>{
  const g=gesture.current;if(!g||event.touches.length!==1){gesture.current=null;return}
  const dx=event.touches[0].clientX-g.x,dy=event.touches[0].clientY-g.y;
  if(!g.axis&&Math.max(Math.abs(dx),Math.abs(dy))>8)g.axis=Math.abs(dx)>Math.abs(dy)*1.4?"x":"y";
  if(g.axis==="x")g.dx=dx;
 };
 const end=()=>{const g=gesture.current;gesture.current=null;if(g?.axis==="x"&&Math.abs(g.dx)>=45&&enabled)onChange(g.dx<0)};
 return <div ref={root} className={styles.pair} data-motion={motion?"enabled":undefined}
  data-definition-language-swipe={enabled?"":undefined} data-testid="bilingual-definition"
  onTouchStart={start} onTouchMove={move} onTouchEnd={end} onTouchCancel={()=>{gesture.current=null}}>
  {[false,true].map(local=><div key={String(local)} data-definition-version={local?"local":"source"}
   data-active={translated===local} aria-hidden={translated!==local}
   ref={element=>{if(element)element.inert=translated!==local}}>
   <ArticleContentNode lead sourceOnly interfaceLanguage={interfaceLanguage} contentLanguage={local?translationLanguage:contentLanguage}
    node={{...node,text:local?node.translation!.trim():node.text,children:[],translation:undefined}}/>
  </div>)}
 </div>;
}
