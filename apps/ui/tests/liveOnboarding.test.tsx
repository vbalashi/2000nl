import React from 'react';
import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {beforeEach,expect,test,vi} from 'vitest';
import {parseTourRecord,tourStorageKey,tourFlows,tourCopy,topics,pausePoint} from '@/lib/onboarding/model';
import {OnboardingProvider,OnboardingSettings,useOnboardingQueryLocked} from '@/components/onboarding/Onboarding';
import {ONBOARDING_SIGNAL,signalOnboarding} from '@/lib/onboarding/signals';
vi.mock('react-joyride',()=>({
 Joyride:({tooltipComponent:Tooltip,steps}: {tooltipComponent:React.ComponentType<any>;steps:unknown[]}) =>
  <Tooltip step={steps[0]} tooltipProps={{}}/>,
}));
const port={prepare:vi.fn(),pause:vi.fn(),completeCore:vi.fn()};
const record={version:1 as const,topic:'collections' as const,step:3,status:'paused' as const,coreCompleted:true};
beforeEach(()=>{localStorage.clear();vi.clearAllMocks();});
function Locked(){return <output data-testid="locked">{String(useOnboardingQueryLocked())}</output>;}
function renderGuide(userId='one',autoStart=false){return render(<OnboardingProvider key={userId} userId={userId} autoStart={autoStart} language="ru" port={port}><OnboardingSettings collections sharing/><Locked/></OnboardingProvider>);}
test('every topic uses complete localization keys with stable step ids',()=>{
 for(const topic of topics){const ids=tourFlows[topic].map(step=>step.id);expect(new Set(ids).size).toBe(ids.length);for(const step of tourFlows[topic])for(const lang of ['en','nl','ru'] as const){expect(tourCopy[lang][step.title]).toBeTruthy();expect(tourCopy[lang][step.body]).toBeTruthy();}}
});
test('checkpoint validation rejects invalid topic, phase, version, and corrupt JSON',()=>{
 expect(parseTourRecord(JSON.stringify(record))).toEqual(record);
 for(const patch of [{topic:'__proto__'},{step:-1},{step:1000},{step:0.5},{version:2},{status:'skip'},{coreCompleted:0}])expect(parseTourRecord(JSON.stringify({...record,...patch}))).toBeNull();
 expect(parseTourRecord('{')).toBeNull();
});
test('saved pause is account scoped; resume opens a stable real topic entry after reload',async()=>{
 localStorage.setItem(tourStorageKey('one'),JSON.stringify(record));const view=renderGuide();
 fireEvent.click(await screen.findByRole('button',{name:'Продолжить знакомство'}));expect(port.prepare).toHaveBeenCalledWith('collections',0);
 expect(screen.getByTestId('locked')).toHaveTextContent('true');
 view.unmount();renderGuide('two');expect(screen.queryByRole('button',{name:'Продолжить знакомство'})).toBeNull();expect(screen.getByTestId('locked')).toHaveTextContent('false');
});
test('first use begins with languages once, existing users can start manually',async()=>{
 renderGuide('new',true);await waitFor(()=>expect(port.prepare).toHaveBeenCalledWith('core',0));expect(port.completeCore).not.toHaveBeenCalled();
 await waitFor(()=>expect(parseTourRecord(localStorage.getItem(tourStorageKey('new')))?.status).toBe('running'));
});
test('unavailable features are omitted from settings rather than sending users to missing controls',()=>{
 render(<OnboardingProvider userId="one" autoStart={false} language="en" port={port}><OnboardingSettings collections={false} sharing={false}/></OnboardingProvider>);
 expect(screen.queryByRole('button',{name:tourCopy.en.sharingTopic})).toBeNull();expect(screen.queryByRole('button',{name:tourCopy.en.incomingTopic})).toBeNull();expect(screen.queryByRole('button',{name:tourCopy.en.collectionsTopic})).toBeNull();
});
test('denied storage leaves topic controls usable and reports that resume is unavailable',async()=>{
 const denied=vi.fn(()=>{throw Error('denied');});
 vi.stubGlobal('localStorage',{getItem:()=>null,setItem:denied,removeItem:()=>{},clear:()=>{},key:()=>null,length:0});
 try{renderGuide();fireEvent.click(screen.getByRole('button',{name:tourCopy.ru.sharingTopic}));await screen.findByRole('alert');expect(port.prepare).toHaveBeenCalledWith('sharing',0);expect(denied).toHaveBeenCalled();}finally{vi.unstubAllGlobals();}
});
test('accepted action signals carry only the action type, never card or account data',()=>{
 const listener=vi.fn();window.addEventListener(ONBOARDING_SIGNAL,listener);act(()=>signalOnboarding('training-saved'));expect(listener.mock.calls[0][0].detail).toBe('training-saved');window.removeEventListener(ONBOARDING_SIGNAL,listener);
});

test('pausing a native panel resumes through its real opener without marking the topic complete',()=>{
 for(const [topic,id,opener] of [['collections','membership','collections'],['collections','name','save'],['card','return','details'],['stats','progress','status'],['sharing','code','more']] as const){const step=tourFlows[topic].findIndex(item=>item.id===id);const checkpoint={...record,topic,step,status:'running' as const};expect(tourFlows[topic][pausePoint(checkpoint)].id).toBe(opener);}
});

test('reloading a completed guide does not navigate or save completion again',async()=>{
 localStorage.setItem(tourStorageKey('one'),JSON.stringify({...record,status:'complete',topic:'core',step:tourFlows.core.length-1}));renderGuide();
 await waitFor(()=>expect(screen.queryByRole('button',{name:'Продолжить знакомство'})).toBeNull());
 expect(port.prepare).not.toHaveBeenCalled();expect(port.pause).not.toHaveBeenCalled();expect(port.completeCore).not.toHaveBeenCalled();
});

test('completed topics survive opening another topic and reloading',async()=>{
 localStorage.setItem(tourStorageKey('one'),JSON.stringify({...record,topic:'stats',status:'complete'}));
 const view=renderGuide();
 expect(await screen.findByRole('button',{name:new RegExp(tourCopy.ru.statsTopic+'.*Пройдено')})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:tourCopy.ru.languagesTopic}));
 await waitFor(()=>expect(parseTourRecord(localStorage.getItem(tourStorageKey('one')))?.completedTopics).toContain('stats'));
 view.unmount();renderGuide();
 expect(await screen.findByRole('button',{name:new RegExp(tourCopy.ru.statsTopic+'.*Пройдено')})).toBeTruthy();
 expect(screen.getByRole('button',{name:new RegExp(tourCopy.ru.languagesTopic+'.*В процессе')})).toBeTruthy();
});
test('checkpoint validation rejects unknown completed topics',()=>{
 expect(parseTourRecord(JSON.stringify({...record,completedTopics:['bogus']}))).toBeNull();
});
test('invitation step targets the check action while retaining the preview readiness gate',()=>{
 const step=tourFlows.incoming.find(item=>item.id==='input')!;
 const form=document.createElement('form');form.dataset.onboarding='invitation-input';
 form.innerHTML='<input><button type="submit">Check invitation</button>';
 document.body.append(form);
 expect(document.querySelector(step.target)).toBe(form.querySelector('button'));
 expect(step.ready).toBe('[data-onboarding="invitation-preview"]');
 form.remove();
});

test('resume waits for guarded navigation and pauses if the learner leaves for settings',async()=>{
 let blocked=true;let destination='settings';let rerenderHost:()=>void=()=>{};
 function Host(){const [,refresh]=React.useState(0);rerenderHost=()=>refresh(n=>n+1);return <OnboardingProvider userId="one" autoStart={false} language="en" port={{
  prepare:()=>{if(!blocked){destination='training';rerenderHost();}},pause:()=>{destination='settings';},completeCore:()=>{},
  canNavigate:!blocked,destination,isPrepared:()=>destination==='training',interrupted:()=>destination==='settings',
 }}><OnboardingSettings collections sharing/><Locked/></OnboardingProvider>;}
 localStorage.setItem(tourStorageKey('one'),JSON.stringify({...record,step:0}));render(<Host/>);
 fireEvent.click(await screen.findByRole('button',{name:tourCopy.en.resume}));
 expect(screen.getByTestId('locked')).toHaveTextContent('false');
 blocked=false;act(()=>rerenderHost());
 await waitFor(()=>expect(screen.getByTestId('locked')).toHaveTextContent('true'));
 destination='settings';act(()=>rerenderHost());
 await waitFor(()=>expect(screen.getByTestId('locked')).toHaveTextContent('false'));
});

test('the last core step stays resumable until the account confirms completion, then pauses once', async () => {
 const saved = () => parseTourRecord(localStorage.getItem(tourStorageKey('new')));
 port.completeCore.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(false);
 const host = render(<OnboardingProvider userId="new" autoStart language="en" port={port}>
  <div data-app-frame data-testid="host"/><OnboardingSettings collections sharing/>
 </OnboardingProvider>);
 const target = host.getByTestId('host');
 vi.spyOn(target, 'getClientRects').mockReturnValue([target.getBoundingClientRect()] as unknown as DOMRectList);
 target.scrollIntoView = vi.fn();
 for (const [index, step] of tourFlows.core.slice(0, -1).entries()) {
  await waitFor(() => expect(saved()).toMatchObject({ step: index, status: 'running' }));
  act(() => window.dispatchEvent(new CustomEvent(ONBOARDING_SIGNAL, { detail: step.next })));
 }
 fireEvent.click(await screen.findByRole('button', { name: tourCopy.en.done }));
 expect(await screen.findByRole('alert')).toHaveTextContent('Try again');
 expect(saved()).toMatchObject({ status: 'running', coreCompleted: false });
 expect(port.pause).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
 await waitFor(() => expect(saved()).toMatchObject({ status: 'complete', coreCompleted: true }));
 expect(port.completeCore).toHaveBeenCalledTimes(2);
 expect(port.pause).toHaveBeenCalledOnce();
});

test('restart delegates to language setup before starting the guide', async () => {
 let continueGuide: (() => void) | undefined;
 const view=render(<OnboardingProvider userId="replay" autoStart={false} language="en" port={port}>
  <OnboardingSettings collections sharing onRestart={start => { continueGuide=start; }}/>
 </OnboardingProvider>);
 fireEvent.click(await screen.findByRole('button',{name:tourCopy.en.restart}));
 expect(continueGuide).toBeTypeOf('function');
 expect(port.prepare).not.toHaveBeenCalled();
 act(() => continueGuide?.());
 await waitFor(() => expect(port.prepare).toHaveBeenCalledWith('core',2));
 await waitFor(() => expect(parseTourRecord(localStorage.getItem(tourStorageKey('replay')))).toMatchObject({skipLanguageSteps:true,status:'running'}));
 view.unmount(); port.prepare.mockClear();
 render(<OnboardingProvider userId="replay" autoStart={false} language="en" port={port}><OnboardingSettings collections sharing/></OnboardingProvider>);
 fireEvent.click(await screen.findByRole('button',{name:tourCopy.en.resume}));
 await waitFor(() => expect(port.prepare).toHaveBeenCalledWith('core',2));
});
