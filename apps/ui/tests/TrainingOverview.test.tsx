import {previewArtUrl} from "@/lib/preview";
import React from 'react';
import {fireEvent,render,screen,cleanup,within} from '@testing-library/react';
import {afterEach,expect,test,vi} from 'vitest';
import userEvent from '@testing-library/user-event';
import {TrainingOverview,type TrainingOverviewItem,type TrainingOverviewState} from '@/components/practice/TrainingOverview';
afterEach(cleanup);
const items:TrainingOverviewItem[]=[{id:'a',name:'Words',language:'Dutch',description:'Words · Direct',summary:'Dutch · 20 exercises',completedToday:12,meaningCount:36,sessionSize:20,canLaunch:true},{id:'b',name:'Idioms',language:'Dutch',description:'Idioms · Direct',summary:'Dutch · 10 exercises',completedToday:null,meaningCount:null,sessionSize:10,canLaunch:true}];
function setup(state:TrainingOverviewState={status:'ready',trainings:items,mainId:'a'},interfaceLanguage:'en'|'nl'|'ru'='en'){const callbacks={onSelect:vi.fn(),onLaunch:vi.fn(),onResume:vi.fn(),onEdit:vi.fn(),onCreate:vi.fn(),onRetry:vi.fn()};render(<TrainingOverview state={state} interfaceLanguage={interfaceLanguage} {...callbacks}/>);return callbacks;}
test('edit and launch take the stable training identity directly',()=>{const c=setup();fireEvent.click(screen.getAllByRole('button',{name:'Edit Idioms'})[0]);expect(c.onEdit).toHaveBeenCalledWith('b');fireEvent.click(screen.getByRole('button',{name:'Start training'}));expect(c.onLaunch).toHaveBeenCalledWith('a');expect(screen.queryByRole('dialog')).toBeNull();});
test('saved training names load by click and keyboard without editing or launching',async()=>{
 const user=userEvent.setup();const c=setup();
 const name=screen.getByRole('button',{name:'Idioms'});
 expect(name).toHaveAttribute('aria-pressed','false');
 expect(screen.getByRole('button',{name:'Words'})).toHaveAttribute('aria-pressed','true');
 await user.click(name);expect(c.onSelect).toHaveBeenLastCalledWith('b');
 name.focus();await user.keyboard('{Enter} ');expect(c.onSelect).toHaveBeenCalledTimes(3);
 await user.click(screen.getByRole('button',{name:'Edit Idioms'}));
 expect(c.onEdit).toHaveBeenCalledWith('b');
 screen.getByRole('button',{name:'Edit Idioms'}).focus();await user.keyboard('{Enter} ');
 expect(c.onEdit).toHaveBeenCalledTimes(3);expect(c.onSelect).toHaveBeenCalledTimes(3);expect(c.onLaunch).not.toHaveBeenCalled();
 await user.click(screen.getByRole('button',{name:'Load Idioms'}));expect(c.onSelect).toHaveBeenLastCalledWith('b');
});
test('an unfinished session overrides the main routine and resumes its identity',()=>{const c=setup({status:'ready',trainings:items,mainId:'a',resume:{sessionId:'session-b',trainingId:'b',completed:3,total:10}});fireEvent.click(screen.getByRole('button',{name:'Continue training'}));expect(c.onResume).toHaveBeenCalledWith('session-b');expect(c.onLaunch).not.toHaveBeenCalled();expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow','3');});
test('unknown activity is omitted rather than presented as zero',()=>{setup({status:'ready',trainings:items,mainId:'b'});expect(screen.queryByText('done today')).toBeNull();expect(screen.queryByText('meanings')).toBeNull();expect(screen.queryByText(/0 cards|Still new/)).toBeNull();});
test('loading, failure and empty are distinct actionable states',async()=>{setup({status:'loading'});expect(screen.queryByRole('status')).toBeNull();expect(await screen.findByRole('status')).toHaveTextContent('Loading');expect(screen.queryByRole('button')).toBeNull();cleanup();let c=setup({status:'error',message:'Could not load training.'});fireEvent.click(screen.getByRole('button',{name:'Try again'}));expect(c.onRetry).toHaveBeenCalled();cleanup();c=setup({status:'ready',trainings:[],mainId:null});fireEvent.click(screen.getAllByRole('button',{name:'Create training'})[0]);expect(c.onCreate).toHaveBeenCalled();});
test('unavailable training cannot start and explains why',()=>{setup({status:'ready',mainId:'a',trainings:[{...items[0],canLaunch:false,unavailableReason:'Source unavailable.'}]});expect(screen.getByRole('button',{name:'Start training'})).toBeDisabled();expect(screen.getByRole('status')).toHaveTextContent('Source unavailable.');});
test('a deleted main identity does not hide other saved training',()=>{setup({status:'ready',mainId:'deleted',trainings:[items[1]]});expect(screen.getByRole('button',{name:'Load Idioms'})).toBeEnabled();});

test('resumed session shows its own completed count, not total activity today',()=>{
 setup({status:'ready',trainings:items,mainId:'a',resume:{sessionId:'second-session',trainingId:'a',completed:4,total:20}});
 expect(screen.queryByText('done')).toBeNull();
 expect(screen.getByText('16 cards left')).toBeVisible();
 expect(screen.queryByText('done today')).toBeNull();
 expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow','4');
});
test('the shared overview localizes visible and accessible actions in Dutch',()=>{
 const c=setup({status:'ready',trainings:items,mainId:'a',resume:{sessionId:'session-a',trainingId:'a',completed:4,total:20}},'nl');
 expect(screen.getByRole('region',{name:'Huidige training'})).toBeInTheDocument();
 expect(screen.getByText('Nog 16 kaarten')).toBeVisible();
 expect(screen.getByRole('progressbar',{name:'Voortgang van de sessie'})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Training hervatten'}));
 expect(c.onResume).toHaveBeenCalledWith('session-a');
 expect(screen.getByRole('button',{name:'Idioms aanpassen'})).toBeInTheDocument();
});
test('Russian overview copy preserves the training name and localizes the action',()=>{
 setup(undefined,'ru');
 expect(screen.getByRole('button',{name:'Изменить «Idioms»'})).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Загрузить «Idioms»'})).toBeInTheDocument();
 expect(screen.getByText('Сохранённые тренировки')).toBeInTheDocument();
});

 test('unknown resumed total does not manufacture remaining cards or a progress bar',()=>{setup({status:'ready',trainings:items,mainId:'a',resume:{sessionId:'unknown-total',trainingId:'a',completed:3,total:null}});expect(screen.getByText('3 cards completed.')).toBeVisible();expect(screen.queryByRole('progressbar')).toBeNull();});

test('highlighted training remains in the complete saved list',()=>{setup();expect(screen.getByRole('button',{name:'Load Words'})).toBeEnabled();expect(screen.getByRole('button',{name:'Load Idioms'})).toBeEnabled();});
test('zero-card plans are not resumable or in progress',()=>{setup({status:'ready',trainings:items,mainId:'a',resume:{sessionId:'empty',trainingId:'a',completed:0,total:0}});expect(screen.queryByRole('button',{name:'Continue training'})).toBeNull();expect(screen.queryByText('IN PROGRESS')).toBeNull();expect(screen.getByRole('button',{name:'Start training'})).toBeEnabled();});

test('empty due-only hero replaces Start with early review before Adjust',()=>{
 const onEarlyReview=vi.fn();const onLaunch=vi.fn();
 render(<TrainingOverview state={{status:'ready',trainings:items,mainId:'a',emptyTraining:{trainingId:'a',message:'No cards are due for review now.',canReviewAhead:true}}} onEarlyReview={onEarlyReview} onLaunch={onLaunch} onResume={vi.fn()} onEdit={vi.fn()} onCreate={vi.fn()} onRetry={vi.fn()}/>);
 expect(screen.queryByRole('button',{name:'Start training'})).toBeNull();
 const action=screen.getByRole('button',{name:'Review ahead'});
 expect(action.parentElement).toContainElement(screen.getByRole('status'));
 fireEvent.click(action);expect(onEarlyReview).toHaveBeenCalledWith('a');expect(onLaunch).not.toHaveBeenCalled();
 expect(screen.getByRole('button',{name:'Load Words'})).toBeEnabled();
});
test('exhausted early-review hero offers adjustment without another empty Start',()=>{
 setup({status:'ready',trainings:items,mainId:'a',emptyTraining:{trainingId:'a',message:'No eligible review cards.',canReviewAhead:false}});
 expect(screen.queryByRole('button',{name:'Start training'})).toBeNull();
 expect(screen.queryByRole('button',{name:'Review ahead'})).toBeNull();
 expect(screen.getAllByRole('button',{name:'Edit Words'})[0]).toBeEnabled();
});

test('saved Load selects identity without launching',()=>{const c=setup();fireEvent.click(screen.getByRole('button',{name:'Load Idioms'}));expect(c.onSelect).toHaveBeenCalledWith('b');expect(c.onLaunch).not.toHaveBeenCalled();});
test("personal training shows only the selected source's progress and expected work",()=>{
 const training={...items[0],name:"Translation",materialTitle:"Van Dale",cardFilter:"both" as const,sessionSize:13,pace:64615};
 setup({status:'ready',trainings:[training],mainId:'a',availability:{trainingId:'a',status:'ready',dueToday:1,totalReviews:1,stillNew:18,totalMeanings:19,totalCards:19}});
 const hero=within(screen.getByRole('region',{name:'Main training'}));
 expect(hero.getByText('Tr').parentElement).toHaveAttribute('aria-hidden','true');
 expect(hero.getByText('Started 1 of 19')).toBeVisible();
 expect(hero.getByText('13 cards')).toBeVisible();
 expect(hero.getByText('~14 min')).toBeVisible();
 expect(hero.queryByText(/Due now|Total reviews|Still new|Van Dale|Personal training|Next session/)).toBeNull();
 expect(hero.queryByRole('progressbar')).toBeNull();
});
test("context progress includes learned cards before the first scheduled review",()=>{
 const training={...items[0],name:"Translation",family:"word-in-context" as const};
 setup({status:'ready',trainings:[training],mainId:'a',availability:{trainingId:'a',status:'ready',dueToday:0,totalReviews:0,stillNew:9,totalMeanings:19,totalCards:19}});
 expect(screen.getByText('Started 10 of 19')).toBeVisible();
});
test("a training without eligible meanings has no progress fraction",()=>{
 setup({status:'ready',trainings:items,mainId:'a',availability:{trainingId:'a',status:'ready',dueToday:0,totalReviews:0,stillNew:0,totalMeanings:0,totalCards:0}});
 expect(screen.queryByText("Started 0 of 0")).toBeNull();
});
test("a second direction cannot be counted as a second meaning",()=>{
 setup({status:'ready',trainings:items,mainId:'a',availability:{trainingId:'a',status:'ready',dueToday:2,totalReviews:2,stillNew:36,totalMeanings:19,totalCards:38}});
 expect(screen.getByText('19 meanings')).toBeVisible();
 expect(screen.queryByText(/Started/)).toBeNull();
});
test("the activity slot survives a delayed read, retry and loaded result",()=>{
 const retry=vi.fn();
 const props={onAvailabilityRetry:retry,onBrowseEditorial:vi.fn(),onLaunch:vi.fn(),onResume:vi.fn(),onEdit:vi.fn(),onCreate:vi.fn(),onRetry:vi.fn()};
 const state={status:'ready' as const,trainings:[{...items[0],cardFilter:'both' as const}],mainId:'a'};
 const pending={trainingId:'a',status:'loading' as const,dueToday:null,totalReviews:null,stillNew:null};
 const view=render(<TrainingOverview {...props} state={{...state,availability:pending}}/>);
 const slot=screen.getByText('Calculating…');
 expect(slot).toHaveAttribute('aria-busy','true');
 expect(screen.queryByText('0')).toBeNull();
 expect(screen.getByRole('button',{name:'Picks'})).toBeVisible();
 view.rerender(<TrainingOverview {...props} state={{...state,availability:{...pending,status:'error'}}}/>);
 fireEvent.click(within(slot).getByRole('button',{name:'Try again'}));
 expect(retry).toHaveBeenCalledOnce();
 view.rerender(<TrainingOverview {...props} state={{...state,availability:{...pending,status:'ready',dueToday:1,totalReviews:1,stillNew:4}}}/>);
 expect(slot).toHaveTextContent('5 cards');
 expect(slot).toHaveAttribute('aria-busy','false');
});
test.each([0,1,19])("an illustrated Pick shows cumulative progress %i and falls back without losing its source", started=>{
 const browse=vi.fn();
 const item={...items[0],name:"Het weer",coverage:{status:"ready" as const,started,total:19},collection:{listId:"topic",artUrl:"/sample.svg",count:19,level:"A2"}};
 render(<TrainingOverview state={{status:"ready",mainId:item.id,trainings:[item]}} onBrowseEditorial={browse} onResume={vi.fn()} onLaunch={vi.fn()} onCreate={vi.fn()} onEdit={vi.fn()} onRetry={vi.fn()}/>);
 const hero=screen.getByRole('region',{name:'Main training'});
 fireEvent.error(hero.querySelector("img")!);
 expect(within(hero).getByText("HW")).toBeVisible();
 fireEvent.click(within(hero).getByRole("button",{name:"Started "+started+" of 19"}));
 expect(browse).toHaveBeenCalledWith("topic");
 expect(within(hero).queryByRole("progressbar")).toBeNull();
});
test('stale availability from another selection is never shown',()=>{setup({status:'ready',trainings:items,mainId:'b',availability:{trainingId:'a',status:'ready',dueToday:999,totalReviews:999,stillNew:999}});expect(screen.queryByText('999')).toBeNull();});
test('all100recipes remain selectable in an independent list',()=>{const all=Array.from({length:100},(_,i)=>({...items[0],id:`saved-${i}`,name:`Saved ${i}`}));setup({status:'ready',trainings:all,mainId:'saved-0'});expect(screen.getAllByRole('button',{name:/^Load Saved /})).toHaveLength(100);expect(screen.getByRole('region',{name:'Saved Trainings'})).toBeVisible();});
test('no saved recipes shows short create guidance, not fake rows',()=>{setup({status:'ready',trainings:[{...items[0],saved:false}],mainId:'a'});expect(screen.getByText(/No saved trainings yet/)).toBeVisible();expect(screen.queryByRole('button',{name:/^Load /})).toBeNull();});

test('ready zero-due reviews offer early review without an expanding empty paragraph',()=>{const early=vi.fn();render(<TrainingOverview state={{status:'ready',trainings:[{...items[0],cardFilter:'review'}],mainId:'a',availability:{trainingId:'a',status:'ready',dueToday:0,totalReviews:12,stillNew:3}}} onEarlyReview={early} onLaunch={vi.fn()} onResume={vi.fn()} onEdit={vi.fn()} onCreate={vi.fn()} onRetry={vi.fn()}/>);fireEvent.click(screen.getByRole('button',{name:'Review ahead'}));expect(early).toHaveBeenCalledWith('a');expect(screen.queryByRole('button',{name:'Start training'})).toBeNull();expect(screen.getByRole('status')).toHaveTextContent('No reviews are due now. New cards are turned off.');});
test('no eligible reviews offer editing rather than an empty start',()=>{setup({status:'ready',trainings:[{...items[0],cardFilter:'review'}],mainId:'a',availability:{trainingId:'a',status:'ready',dueToday:0,totalReviews:0,stillNew:3}});expect(screen.getByRole('button',{name:'Change mix'})).toBeEnabled();expect(screen.queryByRole('button',{name:'Start training'})).toBeNull();});
test('new-only selection ignores review availability when deciding whether to start',()=>{setup({status:'ready',trainings:[{...items[0],cardFilter:'new'}],mainId:'a',availability:{trainingId:'a',status:'ready',dueToday:0,totalReviews:12,stillNew:3}});expect(screen.getByRole('button',{name:'Start training'})).toBeEnabled();expect(screen.queryByRole('button',{name:'Review ahead'})).toBeNull();});

test('authoritative empty plan overrides stale positive availability without expanding hero',()=>{render(<TrainingOverview state={{status:'ready',trainings:[{...items[0],cardFilter:'review'}],mainId:'a',availability:{trainingId:'a',status:'ready',dueToday:4,totalReviews:12,stillNew:3},emptyTraining:{trainingId:'a',message:'No cards due now.',canReviewAhead:true}}} onEarlyReview={vi.fn()} onLaunch={vi.fn()} onResume={vi.fn()} onEdit={vi.fn()} onCreate={vi.fn()} onRetry={vi.fn()}/>);expect(screen.getByRole('button',{name:'Review ahead'})).toBeEnabled();expect(screen.queryByRole('button',{name:'Start training'})).toBeNull();expect(screen.getByRole('status')).toHaveTextContent('No cards due now.');});

test('resumed hero retains only the accepted name while Saved shows the edited recipe',()=>{
 const saved={...items[0],name:'Edited recipe',sourceLabel:'Collection',description:'Words · Reverse'};
 const training={...items[0],name:'Accepted session',sourceLabel:'Dictionary',description:'Words · Direct'};
 setup({status:'ready',trainings:[saved],mainId:'a',resume:{sessionId:'accepted',trainingId:'a',completed:1,total:5,training}});
 const hero=within(screen.getByRole('region',{name:'Current training'}));
 expect(hero.getByRole('heading',{name:'Accepted session',level:2})).toBeVisible();
 expect(hero.queryByText('Dutch · Dictionary')).toBeNull();
 expect(hero.queryByText(/Direct|Reverse/)).toBeNull();
 expect(screen.getByRole('heading',{name:'Edited recipe',level:3})).toBeVisible();
});

 test('positive due reviews start immediately and early review has no trailing arrow',()=>{
 const callbacks={onLaunch:vi.fn(),onResume:vi.fn(),onEdit:vi.fn(),onCreate:vi.fn(),onRetry:vi.fn(),onEarlyReview:vi.fn()};
 const state={status:'ready' as const,trainings:[{...items[0],cardFilter:'review' as const}],mainId:'a',availability:{trainingId:'a',status:'ready' as const,dueToday:73,totalReviews:97,stillNew:1}};
 const view=render(<TrainingOverview state={state} {...callbacks}/>);
 expect(screen.getByRole('button',{name:'Start training'}).querySelectorAll('svg')).toHaveLength(1);fireEvent.click(screen.getByRole('button',{name:'Start training'}));expect(callbacks.onLaunch).toHaveBeenCalledWith('a');
 view.rerender(<TrainingOverview state={{...state,availability:{...state.availability,dueToday:0}}} {...callbacks}/>);
 const button=screen.getByRole('button',{name:'Review ahead'});expect(button.querySelectorAll('svg')).toHaveLength(1);
 fireEvent.click(button);expect(callbacks.onEarlyReview).toHaveBeenCalledWith('a');
 });


test('saved list indicates hidden edges and scrolls upwards independently',()=>{
 setup();
 const list=screen.getByRole('group',{name:'Training'});
 expect(list).not.toHaveAttribute("tabindex");
 expect(list).toContainElement(screen.getByRole('region',{name:'Saved Trainings'}));
 Object.defineProperties(list,{clientHeight:{value:200},scrollHeight:{value:800},scrollTop:{value:0,writable:true}});
 Object.defineProperty(list,"scrollBy",{value:vi.fn()});fireEvent.scroll(list);
 expect(list).toHaveAttribute("tabindex","0");
 expect(screen.queryByRole('button',{name:'Previous saved trainings'})).toBeNull();
 expect(screen.getByRole('button',{name:'More saved trainings'})).toBeVisible();
 list.scrollTop=250;fireEvent.scroll(list);
 fireEvent.click(screen.getByRole('button',{name:'Previous saved trainings'}));
 expect(list.scrollBy).toHaveBeenCalledWith(expect.objectContaining({top:-140}));
 expect(screen.getByRole('button',{name:'More saved trainings'})).toBeVisible();
 list.scrollTop=600;fireEvent.scroll(list);
 expect(screen.getByRole('button',{name:'Previous saved trainings'})).toBeVisible();
 expect(screen.queryByRole('button',{name:'More saved trainings'})).toBeNull();
 list.scrollTop=0;fireEvent.scroll(list);
 expect(screen.queryByRole('button',{name:'Previous saved trainings'})).toBeNull();
});


test('launch holds the start hero; returning shows accepted progress',()=>{
 const initial:TrainingOverviewState={status:'ready',trainings:items,mainId:'a'};
 const callbacks={onLaunch:vi.fn(),onResume:vi.fn(),onEdit:vi.fn(),onCreate:vi.fn(),onRetry:vi.fn()};
 const view=render(<TrainingOverview state={initial} {...callbacks}/>);
 view.rerender(<TrainingOverview state={initial} launchPending {...callbacks}/>);
 const accepted:TrainingOverviewState={...initial,resume:{sessionId:'new-run',trainingId:'a',completed:0,total:5}};
 view.rerender(<TrainingOverview state={accepted} launchPending {...callbacks}/>);
 expect(screen.getByRole('button',{name:'Start training'})).toBeDisabled();
 expect(screen.queryByRole('progressbar')).toBeNull();
 expect(screen.queryByText(/IN PROGRESS/i)).toBeNull();
 view.rerender(<TrainingOverview state={{...accepted,resume:{...accepted.resume!,completed:2}}} {...callbacks}/>);
 expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow','2');
 expect(screen.queryByRole('button',{name:'Start training'})).toBeNull();
});

test('reviews-only with new material explains the restriction and opens Session',()=>{
 const c=setup({status:'ready',trainings:[{...items[0],cardFilter:'review'}],mainId:'a',availability:{trainingId:'a',status:'ready',dueToday:0,totalReviews:0,stillNew:109}});
 expect(screen.getByRole('status')).toHaveTextContent('No reviews are due now. New cards are turned off.');
 fireEvent.click(screen.getByRole('button',{name:'Change mix'}));
 expect(c.onEdit).toHaveBeenCalledWith('a','session');
 expect(c.onLaunch).not.toHaveBeenCalled();
});
test('zero material does not suggest including unavailable new cards',()=>{
 setup({status:'ready',trainings:[{...items[0],cardFilter:'both'}],mainId:'a',availability:{trainingId:'a',status:'ready',dueToday:0,totalReviews:0,stillNew:0}});
 expect(screen.getByRole('status')).toHaveTextContent('No cards match this training.');
 expect(screen.queryByRole('button',{name:'Change mix'})).toBeNull();
 expect(screen.getByRole('button',{name:'No matching cards'})).toBeDisabled();
});


test('an empty launch result stays visible even after positive counts settle',()=>{
 setup({status:'ready',trainings:[{...items[0],cardFilter:'both'}],mainId:'a',availability:{trainingId:'a',status:'ready',dueToday:2,totalReviews:12,stillNew:3},emptyTraining:{trainingId:'a',message:'No cards match this training.',canReviewAhead:false}});
 expect(screen.getByRole('status')).toHaveTextContent('No cards match this training.');
 expect(screen.getByRole('button',{name:'No matching cards'})).toBeDisabled();
});
test('an empty result for the old draft cannot block a saved correction',()=>{
 setup({status:'ready',trainings:[{...items[0],cardFilter:'both',draftKey:'corrected'}],mainId:'a',availability:{trainingId:'a',status:'ready',dueToday:0,totalReviews:0,stillNew:109},emptyTraining:{trainingId:'a',draftKey:'old',message:'Old empty result',canReviewAhead:true}});
 expect(screen.getByRole('button',{name:'Start training'})).toBeEnabled();
 expect(screen.queryByText('Old empty result')).toBeNull();
});


test('failed availability cannot hide authoritative empty guidance or its edit action',()=>{
 const c=setup({status:'ready',trainings:items,mainId:'a',availability:{trainingId:'a',status:'error',dueToday:null,totalReviews:null,stillNew:null},emptyTraining:{trainingId:'a',message:'No matching cards after start.',canReviewAhead:false}});
 expect(screen.getByText('No matching cards after start.')).toBeVisible();
 expect(screen.getByRole('button',{name:'No matching cards'})).toBeDisabled();
 fireEvent.click(screen.getAllByRole('button',{name:'Edit Words'})[0]);
 expect(c.onEdit).toHaveBeenCalledWith('a');
 expect(c.onLaunch).not.toHaveBeenCalled();
});

test('an empty routine keeps its primary slot disabled and editing stays in the corner',()=>{
 const edit=vi.fn();
 render(<TrainingOverview state={{status:'ready',trainings:items,mainId:'a',availability:{trainingId:'a',status:'ready',dueToday:0,totalReviews:0,stillNew:0}}} onLaunch={vi.fn()} onResume={vi.fn()} onEdit={edit} onCreate={vi.fn()} onRetry={vi.fn()}/>);
 expect(screen.getByRole('button',{name:'No matching cards'})).toBeDisabled();
 fireEvent.click(screen.getAllByRole('button',{name:'Edit Words'})[0]);expect(edit).toHaveBeenCalledWith('a');
});

test('only the detailed saved row shows direction icons',()=>{
 const training={...items[0],description:'Words · Direct · New',summary:'Dutch · Words · Direct · New',directionLabel:'Direct',directionModes:['word-to-definition' as const]};
 setup({status:'ready',trainings:[training],mainId:training.id});
 expect(document.querySelectorAll('svg.lucide-arrow-right')).toHaveLength(1);
 expect(screen.queryByLabelText('Words · Direct · New')).toBeNull();
 expect(screen.getByLabelText('Dutch · Words · Direct · New')).toBeInTheDocument();
});

test.each([['spoken','Spoken','message-circle'],['written','Written','file-text']] as const)('frequency icon is shown with its range and accessible profile: %s',(frequencyProfile,frequencyLabel,icon)=>{
 const text=`Words · ${frequencyLabel} Top 100`;
 const training={...items[0],description:text,summary:`Dutch · ${text}`,frequencyProfile,frequencyLabel};
 setup({status:'ready',trainings:[training],mainId:training.id});
 expect(document.querySelectorAll(`svg.lucide-${icon}`)).toHaveLength(1);
 expect(screen.queryByLabelText(text)).toBeNull();
 expect(screen.getByLabelText(`Dutch · ${text}`)).toBeInTheDocument();
});

test('meaning and session limits use distinct icons and retain their labels',()=>{
 const text='Words · First 4 meanings · Up to 10';
 const training={...items[0],description:text,summary:`Dutch · ${text}`,meaningLabel:'First 4 meanings',meaningLimit:4,sessionLimitLabel:'Up to 10',sessionLimitValue:10};
 setup({status:'ready',trainings:[training],mainId:training.id});
 expect(document.querySelectorAll('svg.lucide-list-ordered')).toHaveLength(1);
 expect(document.querySelectorAll('svg.lucide-layers-2')).toHaveLength(1);
 expect(screen.queryByLabelText(text)).toBeNull();
});

test('overview shows the new-to-review ratio with the session icons',()=>{
 const training={...items[0],description:'Words · New + reviews',summary:'Dutch · Words · New + reviews',mixSelectionLabel:'New + reviews',mixAccessibleLabel:'1 new : 3 reviews',mixFilter:'both' as const,mixRatio:3,accessibleDescription:'Words · 1 new : 3 reviews'};
 setup({status:'ready',trainings:[training],mainId:training.id});
 expect(document.querySelectorAll('svg.lucide-scale')).toHaveLength(1);
 expect(document.querySelector('svg.lucide-scale')?.parentElement).toHaveTextContent('1 : 3');
 expect(screen.queryByLabelText('Words · 1 new : 3 reviews')).toBeNull();
});

test.each([['dictionary','Dictionary','book-open'],['collection','Collection','layers'],['shared','Shared','share-2']] as const)('shows %s icon beside the language',(sourceKind,sourceLabel,icon)=>{
 const training={...items[0],sourceKind,sourceLabel,summary:'Dutch · Words',accessibleSummary:`Dutch · ${sourceLabel} · Words`};
 setup({status:'ready',trainings:[training],mainId:training.id});
 expect(screen.queryByRole('img',{name:sourceLabel})).toBeNull();
 expect(document.querySelectorAll(`svg.lucide-${icon}`)).toHaveLength(1);
 expect(screen.getByLabelText(`Dutch · ${sourceLabel} · Words`)).toBeInTheDocument();
});

function editorialRecipe(source: {language: string; title: string; listId: string}): Omit<import("@/lib/training/setups/model").SavedTraining,"id"> {
 return {
   languageCode:source.language, name:source.title,
   draft:{ family:"meaning", scenarioId:"understanding",
     modes:["word-to-definition","definition-to-word"], materialMode:"collection",
     listValue:`curated:${source.listId}`, sessionSize:5, cardFilter:"both",
     newReviewRatio:2, dateWindow:"all", sourceValue:"all" },
 };
}

test('the compact list selects alternatives and keeps edit on the main training',()=>{
 const onSelect=vi.fn(),onEdit=vi.fn(),onBrowseEditorial=vi.fn(),onCreate=vi.fn();
 const featured={...items[1],collection:{level:"A2",count:21,artUrl:"/sample.svg"}};
 const personal={...items[0],id:"personal",name:"Custom"};
 render(<TrainingOverview interfaceLanguage="ru" compactRows
  state={{status:"ready",mainId:"a",trainings:[items[0],featured,personal]}}
  onSelect={onSelect} onEdit={onEdit} onBrowseEditorial={onBrowseEditorial} onCreate={onCreate}
  onLaunch={vi.fn()} onResume={vi.fn()} onRetry={vi.fn()}/>);
 expect(screen.getAllByText("Words")).toHaveLength(1);
 expect(screen.queryByRole("button",{name:"Words"})).toBeNull();
 const featuredButton=screen.getByRole("button",{name:"Idioms"});
 expect(featuredButton).toHaveAccessibleDescription("Редакционная подборка · A2");
 expect(document.querySelector('img[src$="/sample.svg"]')).toBeNull();
 expect(screen.getByRole("region",{name:"Другие тренировки"}).querySelector('svg.lucide-book-open')).not.toBeNull();
 expect(screen.getByRole("button",{name:"Custom"})).toHaveAccessibleDescription("Личная тренировка · Dutch");
 fireEvent.click(featuredButton);
 expect(onSelect).toHaveBeenCalledWith("b");
 expect(screen.queryByRole("button",{name:"Изменить «Custom»"})).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"Изменить «Words»"}));
 expect(onEdit).toHaveBeenCalledWith("a");
 expect(onSelect).toHaveBeenCalledTimes(1);
 fireEvent.click(screen.getByRole("button",{name:"Подборки"}));
 fireEvent.click(screen.getByRole("button",{name:"Создать тренировку"}));
 expect(onBrowseEditorial).toHaveBeenCalledOnce();
 expect(onCreate).toHaveBeenCalledOnce();
});

test.each([0,1])("the collection overview keeps both discovery actions with %i plans",(count)=>{
 const saved=items.slice(0,count);
 render(<TrainingOverview interfaceLanguage="ru" compactRows
  state={{status:"ready",mainId:saved[0]?.id??null,trainings:saved}}
  onBrowseEditorial={vi.fn()} onCreate={vi.fn()} onEdit={vi.fn()} onLaunch={vi.fn()} onResume={vi.fn()} onRetry={vi.fn()}/>);
 expect(screen.getByRole("button",{name:"Подборки"})).toBeEnabled();
 expect(screen.getByRole("button",{name:"Создать тренировку"})).toBeEnabled();
 expect(screen.queryByText("Другие тренировки")).toBeNull();
});

test('renaming or changing a saved Pick keeps its editorial source in the alternatives',async()=>{
 const {AccountTrainingOverview}=await import('@/components/training/pilot/AccountTrainingOverview');
 const {CollectionPreviewProvider}=await import('@/lib/collectionPreview');
 const {emptyTrainingSetups}=await import('@/lib/training/setups/model');
 const preview={title:'Op school',listId:'school',language:'nl' as const,level:'A2',count:12,slug:'dilum-nl-knm-8',version:'a'};
 const active={...preview,title:'In de stad',listId:'city',slug:'city',version:'b',count:14};
 const recipe=editorialRecipe(preview);
 const {parseTrainingSetupsDocument}=await import('@/lib/training/setups/model');
 const dictionaryIds=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'];
 const trainings=[
   {...editorialRecipe(active),id:'active'},
   {...recipe,id:'original'},
   {...recipe,id:'renamed',name:'Study plan'},
   {...recipe,id:'custom',draft:{...recipe.draft,sessionSize:10 as const}},
   {...recipe,id:'personal',name:'Private',draft:{...recipe.draft,listValue:'user:school'}},
   {...recipe,id:'mixed',name:'Mixed',draft:{...recipe.draft,materialMode:'selected-dictionaries' as const,
     dictionaryIds}},
 ];
 const snapshot=emptyTrainingSetups();
 snapshot.document=parseTrainingSetupsDocument(JSON.parse(JSON.stringify({...snapshot.document,trainings,mainTrainingId:'active'})))!;
 const renderOverview=(resuming:boolean)=><CollectionPreviewProvider value={[preview,active]}>
   <AccountTrainingOverview selectedTrainingId="active"
   ownedSession={resuming?{id:"run",trainingId:"custom",completed:2,total:10,draft:snapshot.document.trainings.find(t=>t.id==="custom")!.draft}:undefined}
   activeSessionLabel={resuming?"Morning practice":undefined} interfaceLanguage="ru" languageCode="nl"
   languageOptions={[{value:'nl',label:'Dutch'}]} lists={[{value:'user:school',label:'Private'},{value:'curated:school',label:'Op school'},{value:'curated:city',label:'In de stad'}]} dictionaries={dictionaryIds.map(value=>({value,label:value}))}
   scenarios={[{value:'understanding',label:'Words',modes:['word-to-definition','definition-to-word']}]}
   snapshot={snapshot} accountStatus="ready" initialDraft={recipe.draft} pending={false} ready continueDisabled={false}
   materialUnavailable="Unavailable" partialMaterialNotice="Partial" setupUnavailable="Unavailable" translationUnavailable="Unavailable"
   translationLanguage="en" onSelect={vi.fn()} onCreate={vi.fn()} onDefaultLaunch={vi.fn()} onContinue={vi.fn()} onRetry={vi.fn()}/>
 </CollectionPreviewProvider>;
 const view=render(renderOverview(false));
 expect(screen.getByRole('button',{name:'Study plan'})).toHaveAccessibleDescription(/Редакционная подборка/);
 expect(screen.getAllByRole('button',{name:'Op school',description:/Редакционная подборка/})).toHaveLength(2);
 for(const name of ['Private','Mixed']) {
   const row=screen.getByRole('button',{name});
   expect(row).toHaveAccessibleDescription(/Личная тренировка/);
   expect(row.querySelector('img')).toBeNull();
 }
 expect(document.querySelector(`[data-recipe="selected"] img[src$="${previewArtUrl(active)}"]`)).not.toBeNull();
 expect(document.querySelectorAll('svg.lucide-school[fill="none"]')).toHaveLength(3);
 expect(document.querySelectorAll('img')).toHaveLength(1);
 view.rerender(renderOverview(true));
 expect(screen.getByRole('heading',{name:'Morning practice'})).toBeVisible();
 expect(document.querySelector(`[data-resuming="true"] img[src$="${previewArtUrl(preview)}"]`)).not.toBeNull();
});

test('compact personal overview puts the word score after Start and leaves material recovery first',()=>{
 const onLaunch=vi.fn(),open=vi.fn();
 const plan:TrainingOverviewItem={...items[0],name:"Мои глаголы",sourceKind:"collection",sourceLabel:"Коллекция",
   materialTitle:"На работе",directionModes:["word-to-definition"],directionLabel:"Прямой"};
 const props={interfaceLanguage:"ru" as const,compactRows:true,wordProgress:<button onClick={open}>Мои слова</button>,
   onManageLanguages:vi.fn(),onOpenLibrary:vi.fn(),onBrowseEditorial:vi.fn(),onLaunch,onCreate:vi.fn(),onEdit:vi.fn(),onResume:vi.fn(),onRetry:vi.fn()};
 const state={status:"ready" as const,mainId:"a",trainings:[plan]};
 const view=render(<TrainingOverview {...props} state={state}/>);
 const start=screen.getByRole("button",{name:"Начать тренировку"});
 const words=screen.getByRole("button",{name:"Мои слова"});
 expect(start.compareDocumentPosition(words)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 expect(words.compareDocumentPosition(screen.getByRole("button",{name:"Подборки"}))&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 expect(screen.queryByText("Коллекция · На работе")).toBeNull();
 expect(screen.queryByText(/Слово → значение · До 20 карточек/)).toBeNull();
 expect(document.querySelector('svg.lucide-layers, svg.lucide-arrow-right')).toBeNull();
 fireEvent.click(words);expect(open).toHaveBeenCalledOnce();expect(onLaunch).not.toHaveBeenCalled();
 fireEvent.click(start);expect(onLaunch).toHaveBeenCalledWith("a");
 view.rerender(<TrainingOverview {...props} state={{...state,trainings:[{...plan,canLaunch:false,needsMaterial:true,unavailableReason:"Нет доступа"}]}}/>);
 expect(screen.queryByRole("button",{name:"Мои слова"})).toBeNull();
 expect(screen.getByText("Нет доступа")).toBeVisible();
});

test('renamed variants show only name, progress and colour on the cover while saved Picks use the shared outline',()=>{
 const original={...items[0],name:"Nederlands",editorial:true,collection:{slug:"dilum-nl-trein",level:"A1",count:12,artUrl:"/sample.svg",started:3}};
 const personal={...original,id:"copy",name:"По утрам",editorial:false,materialTitle:original.name};
 const other={...items[1],name:"Новая тема",materialTitle:"Материалы курса"};
 render(<TrainingOverview interfaceLanguage="ru" compactRows
  state={{status:"ready",mainId:personal.id,trainings:[original,personal,other]}}
  onLaunch={vi.fn()} onResume={vi.fn()} onEdit={vi.fn()} onCreate={vi.fn()} onRetry={vi.fn()}/>);
 const cover=screen.getByRole("region",{name:"Основная тренировка"});
 expect(within(cover).queryByText("Личная тренировка · Nederlands")).toBeNull();
 expect(within(cover).getByText("Начато 3 из 12")).toBeVisible();
 const list=screen.getByRole("region",{name:"Другие тренировки"});
 expect(list.querySelector("img")).toBeNull();
 expect(list.querySelector('svg[viewBox="0 0 32 32"][fill="none"]')).not.toBeNull();
 expect(cover.querySelector('img[src$="/sample.svg"]')).not.toBeNull();
 expect(screen.getByRole("button",{name:"Новая тема"})).toHaveAccessibleDescription("Личная тренировка · Материалы курса");
 expect(screen.getByText("НТ")).toHaveAttribute("aria-hidden","true");
});

test('choosing a different saved training while paused leaves the current queue intact until an explicit start',()=>{
 vi.spyOn(HTMLDialogElement.prototype,"showModal").mockImplementation(function(this:HTMLDialogElement){this.open=true;});
 vi.spyOn(HTMLDialogElement.prototype,"close").mockImplementation(function(this:HTMLDialogElement){this.open=false;});
 try{
  const onSelect=vi.fn(),onLaunch=vi.fn(),onResume=vi.fn(),onEdit=vi.fn();
  render(<TrainingOverview interfaceLanguage="ru" compactRows
    state={{status:"ready",mainId:"a",trainings:items,resume:{sessionId:"session-a",trainingId:"a",completed:3,total:10}}}
    onSelect={onSelect} onLaunch={onLaunch} onResume={onResume} onEdit={onEdit} onCreate={vi.fn()} onRetry={vi.fn()}/>);
  const other=screen.getByRole("button",{name:"Idioms"});
  fireEvent.click(other);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"Изменить «Idioms»"}));
  expect(onEdit).toHaveBeenCalledWith("b");
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(other);
  const prompt=screen.getByRole("dialog",{name:"На паузе «Words»"});
  expect(prompt).toHaveTextContent("Пройдено 3 карточки из 10");
  fireEvent.click(within(prompt).getByRole("button",{name:"Отмена"}));
  expect(onSelect).not.toHaveBeenCalled();expect(onLaunch).not.toHaveBeenCalled();expect(onResume).not.toHaveBeenCalled();
  fireEvent.click(other);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"Продолжить тренировку"}));
  expect(onResume).toHaveBeenCalledWith("session-a");expect(onLaunch).not.toHaveBeenCalled();
  fireEvent.click(other);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"Начать «Idioms»"}));
  expect(onSelect).not.toHaveBeenCalled();expect(onLaunch).toHaveBeenCalledWith("b");
 }finally{cleanup();vi.restoreAllMocks();}
});

test.each([false,true])("the saved Pick requires confirmation before replacing a different run, early review %s", early => {
 vi.spyOn(HTMLDialogElement.prototype,"showModal").mockImplementation(function(this:HTMLDialogElement){this.open=true;});
 vi.spyOn(HTMLDialogElement.prototype,"close").mockImplementation(function(this:HTMLDialogElement){this.open=false;});
 try {
  const onLaunch=vi.fn(), onEarlyReview=vi.fn(), onResume=vi.fn();
  render(<TrainingOverview interfaceLanguage="en" compactRows
    state={{status:"ready",mainId:"b",preferSelected:true,trainings:items,
      resume:{sessionId:"session-a",trainingId:"a",completed:3,total:10,training:items[0]},
      availability:{trainingId:"b",status:"ready",dueToday:early?0:3,totalReviews:5,stillNew:0}}}
    onLaunch={onLaunch} onEarlyReview={onEarlyReview} onResume={onResume} onEdit={vi.fn()} onCreate={vi.fn()} onRetry={vi.fn()}/>);
  const hero=within(screen.getByRole("region",{name:"Main training"}));
  expect(hero.getByRole("heading",{name:"Idioms"})).toBeVisible();
  expect(hero.getByRole("button",{name:/Continue training.*Words/})).toBeEnabled();
  fireEvent.click(hero.getByRole("button",{name:early?"Review ahead":"Start training"}));
  expect(onLaunch).not.toHaveBeenCalled();
  expect(onEarlyReview).not.toHaveBeenCalled();
  const dialog=within(screen.getByRole("dialog",{name:"“Words” is paused"}));
  fireEvent.click(dialog.getByRole("button",{name:"Start Idioms"}));
  expect(early?onEarlyReview:onLaunch).toHaveBeenCalledExactlyOnceWith("b");
  expect(early?onLaunch:onEarlyReview).not.toHaveBeenCalled();
  expect(onResume).not.toHaveBeenCalled();
 } finally { cleanup();vi.restoreAllMocks(); }
});

test('a personal plan with no matching cards offers the library and editor without inferring an empty collection',()=>{
 const onLaunch=vi.fn(),onEdit=vi.fn(),onOpenLibrary=vi.fn();
 render(<TrainingOverview interfaceLanguage="ru" compactRows
  state={{status:"ready",mainId:"a",trainings:[{...items[0],sourceKind:"collection",cardFilter:"both"}],
   availability:{trainingId:"a",status:"ready",dueToday:0,totalReviews:0,stillNew:0}}}
  onLaunch={onLaunch} onEdit={onEdit} onOpenLibrary={onOpenLibrary} onResume={vi.fn()} onCreate={vi.fn()} onRetry={vi.fn()}/>);
 expect(screen.getByRole("status")).toHaveTextContent("Нет подходящих карточек");
 fireEvent.click(screen.getByRole("button",{name:"Библиотека"}));expect(onOpenLibrary).toHaveBeenCalledOnce();
 fireEvent.click(screen.getByRole("button",{name:"Изменить тренировку"}));expect(onEdit).toHaveBeenCalledWith("a");
 expect(onLaunch).not.toHaveBeenCalled();
});

test('the account overview resolves real list and dictionary labels and ignores a disabled source',async()=>{
 const {AccountTrainingOverview}=await import('@/components/training/pilot/AccountTrainingOverview');
 const {CollectionPreviewProvider}=await import('@/lib/collectionPreview');
 const {emptyTrainingSetups}=await import('@/lib/training/setups/model');
 const preview={title:'Example',listId:'sample',language:'nl' as const,level:'A1',count:8,slug:'example',version:'a'};
 const recipe=editorialRecipe(preview);
 const active={...recipe,id:'active',name:'Практика',draft:{...recipe.draft,listValue:'user:own'}};
 const shared={...recipe,id:'shared',name:'Повторение',draft:{...recipe.draft,listValue:'user:received'}};
 const dictionaries={...recipe,id:'multi',name:'Словари курса',draft:{...recipe.draft,materialMode:'selected-dictionaries' as const,dictionaryIds:['one','two'],listValue:''}};
 const snapshot=emptyTrainingSetups();
 snapshot.document={...snapshot.document,trainings:[active,shared,dictionaries,{...recipe,id:'unavailable'}],mainTrainingId:'active'};
 render(<CollectionPreviewProvider value={[preview]}><AccountTrainingOverview selectedTrainingId="active" interfaceLanguage="ru" languageCode="nl"
   languageOptions={[{value:'nl',label:'Dutch'}]} lists={[{value:'user:own',label:'Уроки'},{value:'user:received',label:'Из класса',ownership:'received'},{value:'curated:sample',label:'Example',disabled:true}]}
   dictionaries={[{value:'one',label:'One'},{value:'two',label:'Two'}]} scenarios={[{value:'understanding',label:'Words',modes:['word-to-definition','definition-to-word']}]}
   snapshot={snapshot} accountStatus="ready" initialDraft={recipe.draft} pending={false} ready continueDisabled={false} sourcesSettled
   materialUnavailable="Нет доступа" partialMaterialNotice="Partial" setupUnavailable="Unavailable" translationUnavailable="Unavailable"
   translationLanguage="en" onSelect={vi.fn()} onCreate={vi.fn()} onDefaultLaunch={vi.fn()} onContinue={vi.fn()} onRetry={vi.fn()}/>
 </CollectionPreviewProvider>);
 expect(screen.queryByText('Коллекция · Уроки')).toBeNull();
 expect(screen.getByRole('button',{name:'Повторение'})).toHaveAccessibleDescription('Общая коллекция · Из класса');
 expect(screen.getByRole('button',{name:'Словари курса'})).toHaveAccessibleDescription('Личная тренировка · One, Two');
 expect(screen.getByRole('button',{name:'Example'})).toHaveAccessibleDescription(/Нет доступа/);
 expect(document.querySelector('img')).toBeNull();
});

test.each([undefined, "1–300"])("the compact empty cover announces the outcome once, filter range %s", frequencyRange => {
 const onEdit=vi.fn();
 const plan={...items[0],name:"My practice",editorial:false,collection:{level:"B1",count:20},frequencyRange,cardFilter:"both" as const};
 render(<TrainingOverview interfaceLanguage="ru" compactRows
  state={{status:"ready",mainId:"a",trainings:[plan],
   availability:{trainingId:"a",status:"ready",dueToday:0,totalReviews:0,stillNew:0}}}
  onLaunch={vi.fn()} onEdit={onEdit} onResume={vi.fn()} onCreate={vi.fn()} onRetry={vi.fn()}/>);
 const action=screen.getByRole("button",{name:"Нет подходящих карточек"});
 expect(action).toBeDisabled();
 expect(action).toHaveAccessibleDescription(frequencyRange ? /Все слова.*1–300/ : /источник, упражнения или фильтры/);
 expect(screen.getAllByText(/Нет подходящих карточек/)).toHaveLength(1);
 expect(action.parentElement).toContainElement(screen.getByRole("status"));
 fireEvent.click(screen.getByRole("button",{name:"Изменить «My practice»"}));
 expect(onEdit).toHaveBeenCalledWith("a");
});

test("saved search only filters rows, handles accents, current and no matches, and restores keyboard focus", async()=>{
 const user=userEvent.setup(), onSelect=vi.fn();
 const trainings=[{...items[0],name:"Main plan"},{...items[1],name:"In het café"},
  {...items[1],id:"copy",name:"Favourite",materialTitle:"Op school"},{...items[1],id:"fake",name:"Fake",saved:false}];
 render(<TrainingOverview interfaceLanguage="ru" compactRows
   state={{status:"ready",mainId:"a",trainings}} wordProgress={<button>Мои слова</button>}
   onSelect={onSelect} onLaunch={vi.fn()} onEdit={vi.fn()} onResume={vi.fn()} onCreate={vi.fn()} onRetry={vi.fn()}/>);
 expect(screen.queryByRole("heading",{name:"Другие тренировки"})).toBeNull();
 expect(screen.queryByRole("button",{name:/Язык тренировок/})).toBeNull();
 const toggle=screen.getByRole("button",{name:"Поиск по тренировкам"});
 expect(screen.queryByRole("searchbox")).toBeNull();
 await user.click(toggle);
 const search=screen.getByRole("searchbox");
 expect(search).toHaveFocus();
 await user.type(search,"CAFE");
 expect(screen.getByRole("button",{name:"In het café"})).toBeVisible();
 expect(screen.queryByRole("button",{name:"Favourite"})).toBeNull();
 await user.click(screen.getByRole("button",{name:"Очистить поиск"}));
 expect(search).toHaveFocus();
 await user.type(search,"school");
 expect(screen.getByRole("button",{name:"Favourite"})).toHaveAccessibleDescription(/Op school/);
 fireEvent.change(search,{target:{value:"fake"}});
 expect(screen.getByRole("status")).toHaveTextContent("Тренировки не найдены");
 fireEvent.change(search,{target:{value:"main"}});
 expect(screen.getByRole("status")).toHaveTextContent("Эта тренировка уже открыта");
 expect(screen.getByRole("button",{name:"Мои слова"})).toBeVisible();
 await user.keyboard("{Escape}");
 expect(toggle).toHaveFocus();
 expect(toggle).toHaveAttribute("aria-expanded","false");
 expect(screen.getByRole("button",{name:"In het café"})).toBeVisible();
 expect(onSelect).not.toHaveBeenCalled();
});

test("filtering saved trainings by language cannot interrupt a paused session", async()=>{
 const user=userEvent.setup(), onResume=vi.fn(), onSelect=vi.fn(), onLaunch=vi.fn();
 const languages=[{id:"nl",label:"Нидерландский"},{id:"en",label:"Английский"}];
 const trainings=[{...items[0],languageCode:"nl"},{...items[1],languageCode:"nl"},
   {...items[1],id:"english",languageCode:"en",name:"Shopping",language:"English"}];
 render(<TrainingOverview interfaceLanguage="ru" compactRows trainingLanguages={languages}
   state={{status:"ready",mainId:"a",trainings,resume:{sessionId:"keep",trainingId:"a",completed:2,total:5}}}
   onResume={onResume} onSelect={onSelect} onLaunch={onLaunch} onEdit={vi.fn()} onCreate={vi.fn()} onRetry={vi.fn()}/>);
 const filter=screen.getByRole("button",{name:/Язык тренировок.*Все языки/});
 await user.click(filter);
 await user.click(screen.getByRole("menuitemradio",{name:"Английский"}));
 expect(filter).toHaveFocus();
 expect(screen.getByRole("button",{name:"Shopping"})).toBeVisible();
 expect(screen.queryByRole("button",{name:"Idioms"})).toBeNull();
 expect(onSelect).not.toHaveBeenCalled();
 expect(onLaunch).not.toHaveBeenCalled();
 await user.click(screen.getByRole("button",{name:"Продолжить тренировку"}));
 expect(onResume).toHaveBeenCalledWith("keep");
});

test.each([15, 16, 20])('a resumed %i-card run shows one thread and an estimate for just the remainder', total => {
  const item = {...items[0], editorial:false, collection:{listId:'picks-list', level:'A2', count:22, started:2}};
  const open = vi.fn(), resume = vi.fn();
  render(<TrainingOverview onBrowseEditorial={open} onResume={resume} onEdit={vi.fn()} onLaunch={vi.fn()}
    onRetry={vi.fn()} onCreate={vi.fn()} state={{ status:'ready', trainings:[item], mainId:item.id,
      resume:{sessionId:'run',trainingId:item.id,completed:total-8,total,pace:20000} }} />);
  const hero = within(screen.getByRole('region',{name:'Current training'}));
  expect(hero.getByText('8 cards left')).toBeVisible();
  expect(hero.getByText('~3 min')).toBeVisible();
  const thread=hero.getByRole('progressbar');
  expect(thread.querySelectorAll('[data-completed]')).toHaveLength(total===15 ? 15 : 0);
  expect(thread).toHaveAttribute('aria-valuenow',String(total-8));
  expect(hero.queryByText(/Meanings started|Personal training|Word ↔ meaning/)).toBeNull();
  fireEvent.click(hero.getByRole('button',{name:'Started 2 of 22'}));
  expect(open).toHaveBeenCalledWith('picks-list');
  expect(resume).not.toHaveBeenCalled();
});

test('resumed coverage follows the accepted recipe even if the preset ID is unchanged',()=>{
 const resume={sessionId:"run",trainingId:"a",completed:2,total:5};
 const translation={...items[0],name:"Translation",draftKey:"accepted",family:"word-in-context" as const};
 const props={onResume:vi.fn(),onLaunch:vi.fn(),onRetry:vi.fn(),onCreate:vi.fn(),onEdit:vi.fn()};
 const state={status:"ready" as const,mainId:"a",resume:{...resume,training:translation},
  availability:{trainingId:"a",status:"ready" as const,dueToday:1,totalReviews:1,stillNew:18,totalMeanings:19,totalCards:19}};
 const view=render(<TrainingOverview {...props} state={{...state,trainings:[{...translation,draftKey:"edited"}]}}/>);
 expect(screen.queryByText("Started 1 of 19")).toBeNull();
 expect(screen.getByText("3 cards left")).toBeVisible();
 view.rerender(<TrainingOverview {...props} state={{...state,trainings:[translation]}}/>);
 expect(screen.getByText("Started 1 of 19")).toBeVisible();
 expect(screen.getByText("3 cards left")).toBeVisible();
});

test('coverage failure can be retried independently and never substitutes eligible reviews',()=>{
 const retry=vi.fn();
 const training={...items[0],cardFilter:"both" as const,coverage:{status:"error" as const,retry}};
 setup({status:'ready',trainings:[training],mainId:'a',availability:{trainingId:'a',status:'ready',dueToday:1,totalReviews:1,stillNew:18,totalMeanings:19,totalCards:19}});
 expect(screen.queryByText(/Started/)).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:/Could not refresh progress.*Try again/}));
 expect(retry).toHaveBeenCalledOnce();
 expect(screen.getByText("19 cards")).toBeVisible();
});
