import { goBackFrom } from "./support/trainingBack";
import React from 'react';
import {afterEach,beforeAll,expect,test,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {ApprovedTrainingBuilder} from '@/components/training/pilot/ApprovedTrainingBuilder';
afterEach(cleanup);
beforeAll(()=>{
 Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.setAttribute('open','');}});
 Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.removeAttribute('open');}});
});
function props(){return {
 interfaceLanguage:'en' as const,draft:{family:'meaning' as const,scenarioId:'understanding',modes:['word-to-definition' as const],cardFilter:'review' as const,listValue:'all',newReviewRatio:2,dateWindow:'all' as const,sourceValue:'all',sessionSize:5},
 languageCode:'nl',languageOptions:[],lists:[],dictionaries:[],sources:[],scenarios:[],languagePending:false,dictionariesLoading:false,translationLanguage:'ru',name:'Original',onNameChange:vi.fn(),onLanguageChange:vi.fn(),onDraftChange:vi.fn(),onSelectFamily:vi.fn(),onToggleMode:vi.fn(),onMixChange:vi.fn(),onBack:vi.fn(),onSave:vi.fn(async()=>true),onBeginSave:vi.fn(),onStart:vi.fn(),saveDisabled:false,startDisabled:false,saveLabel:'Update training',startLabel:'Start training',canSave:true,editing:true,onSaveAs:vi.fn(async(_name:string)=>true),onDelete:vi.fn(async()=>true),saveAsLabel:'Save as…',deleteLabel:'Delete training'
};}
test("browser Back cancels the saved training menu, copy and deletion without mutating the recipe", async () => {
  const p = props();
  render(<ApprovedTrainingBuilder {...p} />);
  const menu = screen.getByLabelText("Save as…");
  fireEvent.click(menu);
  expect(menu.closest("details")).toHaveAttribute("open");
  await goBackFrom(1);
  expect(menu.closest("details")).not.toHaveAttribute("open");
  expect(menu).toHaveFocus();

  fireEvent.click(menu);
  await waitFor(() => expect(history.state?.__backLayer).toBe(1));
  fireEvent.click(screen.getByRole("button", {name: "Save as…"}));
  const copy = screen.getByRole("dialog", {name: "Save as…"});
  fireEvent.change(within(copy).getByRole("textbox"), {target: {value: "Copy"}});
  await goBackFrom(1);
  expect(screen.getByRole("dialog", {name: "Discard unsaved changes?"})).toBeVisible();
  expect(screen.getByRole("button", {name: "Keep editing"})).toHaveFocus();
  await goBackFrom(2);
  expect(within(copy).getByRole("textbox")).toHaveValue("Copy");
  await goBackFrom(1);
  fireEvent.click(screen.getByRole("button", {name: "Discard"}));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(menu.closest("details")).not.toHaveAttribute("open");
  await waitFor(() => expect(history.state?.__backLayer).toBeUndefined());

  fireEvent.click(screen.getByRole("button", {name: "Delete training"}));
  expect(screen.getByRole("dialog", {name: "Delete training?"})).toBeVisible();
  await goBackFrom(1);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("Original")).toBeVisible();
  for (const action of [p.onBack, p.onNameChange, p.onSaveAs, p.onDelete, p.onSave, p.onStart]) {
    expect(action).not.toHaveBeenCalled();
  }
});

test('existing name is inline; Update saves directly and Delete is one footer action',async()=>{
 const p=props();render(<ApprovedTrainingBuilder {...p}/>);
 fireEvent.click(screen.getByRole('button',{name:'Training name'}));
 fireEvent.change(screen.getByRole('textbox',{name:'Training name'}),{target:{value:'Renamed'}});
 expect(p.onNameChange).toHaveBeenCalledWith('Renamed');
 fireEvent.click(screen.getByRole('button',{name:'Update training'}));
 await waitFor(()=>expect(p.onSave).toHaveBeenCalledOnce());
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 const remove=screen.getByRole('button',{name:'Delete training'});
 expect(remove.closest('footer')).not.toBeNull();fireEvent.click(remove);expect(p.onDelete).not.toHaveBeenCalled();
 const dialog=screen.getByRole("dialog",{name:"Delete training?"});
 expect(within(dialog).getByRole("button",{name:"Cancel"})).toHaveFocus();
 fireEvent.click(within(dialog).getByRole("button",{name:"Delete training"}));
 await waitFor(()=>expect(p.onDelete).toHaveBeenCalledOnce());
});
test('Save as uses a separate name and keeps failed prompt open before successful creation',async()=>{
 const p=props();p.onSaveAs.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
 render(<ApprovedTrainingBuilder {...p}/>);
 const summary=screen.getByLabelText('Save as…');fireEvent.click(summary);
 fireEvent.click(screen.getByRole('button',{name:'Save as…'}));
 const dialog=screen.getByRole('dialog',{name:'Save as…'});
 fireEvent.change(within(dialog).getByRole('textbox'),{target:{value:'  Copy  '}});
 fireEvent.click(within(dialog).getByRole('button',{name:'Save as…'}));
 await waitFor(()=>expect(p.onSaveAs).toHaveBeenCalledWith('Copy'));
 expect(p.onNameChange).not.toHaveBeenCalled();expect(p.onSave).not.toHaveBeenCalled();
 expect(dialog).toBeInTheDocument();
 await waitFor(()=>expect(within(dialog).getByRole('button',{name:'Save as…'})).toBeEnabled());
 fireEvent.click(within(dialog).getByRole('button',{name:'Save as…'}));
 await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});
test('new training retains name prompt; copy/deletion controls do not appear',()=>{
 const p=props();render(<ApprovedTrainingBuilder {...p} editing={false} saveLabel="Save training"/>);
 expect(screen.queryByRole('textbox',{name:'Training name'})).not.toBeInTheDocument();
 expect(screen.queryByLabelText('Save as…')).not.toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Delete training'})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Save training'}));
 expect(screen.getByRole('dialog',{name:'Save training'})).toBeInTheDocument();
 expect(p.onSave).not.toHaveBeenCalled();
});

test('failed deletion keeps confirmation visible and original recipe intact',async()=>{
 const p=props();p.onDelete.mockResolvedValueOnce(false);render(<ApprovedTrainingBuilder {...p}/>);
 fireEvent.click(screen.getByRole('button',{name:'Delete training'}));
 const dialog=screen.getByRole('dialog',{name:'Delete training?'});
 fireEvent.click(within(dialog).getByRole('button',{name:'Delete training'}));
 await waitFor(()=>expect(p.onDelete).toHaveBeenCalledOnce());
 await waitFor(()=>expect(within(dialog).getByRole('button',{name:'Delete training'})).toBeEnabled());
 expect(dialog).toBeInTheDocument();expect(p.onNameChange).not.toHaveBeenCalled();
});

test('unsaved indicator is accessible and clears when parent reports the saved baseline',()=>{
 const p=props();const view=render(<ApprovedTrainingBuilder {...p} hasUnsavedChanges/>);
 expect(screen.getByRole('status',{name:'Unsaved changes'})).toBeInTheDocument();
 expect(screen.getByRole('button',{name:p.saveLabel})).toBeInTheDocument();
 view.rerender(<ApprovedTrainingBuilder {...p} hasUnsavedChanges={false}/>);
 expect(screen.queryByRole('status',{name:'Unsaved changes'})).not.toBeInTheDocument();
});

test.each([
 ['en','Today','Saved word activity filters still apply: '],
 ['nl','Vandaag','Opgeslagen filters voor woordactiviteit blijven gelden: '],
 ['ru','Сегодня','Сохранённые фильтры активности слов по-прежнему действуют: '],
] as const)('YouTube is editable but the saved date still applies in %s',(locale,today,notice)=>{
 const p=props();
 const draft={...p.draft,sourceValue:'kind:youtube',dateWindow:'today' as const};
 render(<ApprovedTrainingBuilder {...p} interfaceLanguage={locale} draft={draft}/>);
 const filters=document.querySelector<HTMLButtonElement>('[data-builder-section="filters"]')!;
 fireEvent.click(filters);
 const youtube=screen.getByRole('button',{name:'YouTube',pressed:true});
 expect(filters).toHaveAccessibleName(/YouTube/);
 expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
 const message=screen.getByText(text=>text.startsWith(notice+today));
 expect(message).not.toHaveTextContent('YouTube');
 expect(p.onDraftChange).not.toHaveBeenCalled();
 const choices=within(youtube.closest('details')!);
 fireEvent.click(choices.getByRole('button',{pressed:false}));
 expect(p.onDraftChange).toHaveBeenCalledOnce();
 const update=p.onDraftChange.mock.calls[0][0] as (value:typeof draft)=>typeof draft;
 expect(update(draft)).toEqual({...draft,sourceValue:'all'});
});
test('default activity scope needs no notice and opening controls does not change its values',()=>{
 const p=props();render(<ApprovedTrainingBuilder {...p}/>);
 fireEvent.click(screen.getByRole('button',{name:/^Filters /}));
 expect(screen.queryByText(/Saved word activity filters/)).not.toBeInTheDocument();
 expect(screen.queryByText('Word activity')).not.toBeInTheDocument();
 expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
 expect(p.onDraftChange).not.toHaveBeenCalled();
});

test('clearing a Library query keeps the selected collection language',()=>{
 const p=props();const draft={...p.draft,materialMode:'collection' as const,librarySelection:{languageCode:'en',query:'bank',category:'headwords' as const}};render(<ApprovedTrainingBuilder {...p} draft={draft}/>);
 fireEvent.click(screen.getByRole('button',{name:/^Filters /}));fireEvent.click(screen.getByRole('button',{name:'Clear Library selection'}));
 const update=p.onDraftChange.mock.calls.at(-1)![0] as (current:typeof draft)=>typeof draft;expect(update(draft).librarySelection).toEqual({languageCode:'en',query:'',category:'headwords'});
});

 test.each(['idiom','word-in-context'] as const)('source words have a separate explicit choice for %s',family=>{
  const p=props();const draft={...p.draft,family};render(<ApprovedTrainingBuilder {...p} draft={draft}/>);
  expect(screen.getByRole('button',{name:/^Exercises /})).toHaveTextContent('Source words: Learning only');
  fireEvent.click(screen.getByRole('button',{name:/^Filters /}));
  expect(screen.queryByRole('group',{name:'Source words'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:/^Exercises /}));
  expect(screen.getByRole('button',{name:'Learning only'})).toHaveAttribute('aria-pressed','true');
  fireEvent.click(within(screen.getByRole('group',{name:'Source words'})).getByRole('button',{name:'All words'}));
  const update=p.onDraftChange.mock.calls.at(-1)![0] as (current:typeof draft)=>typeof draft & {sourceWordStatus:string};
  expect(update(draft)).toMatchObject({sourceWordStatus:'all',cardFilter:'review'});
 });

test('part-of-speech disclosure hides its choices until opened and keeps them out of keyboard access when closed',()=>{
 const p=props();render(<ApprovedTrainingBuilder {...p}/>);fireEvent.click(screen.getByRole('button',{name:/^Filters /}));
 const trigger=screen.getByRole('button',{name:/^Part of speech /});const body=document.getElementById(trigger.getAttribute('aria-controls')!)!;
 expect(body).toHaveAttribute('inert');expect(body).toHaveAttribute('aria-hidden','true');
 fireEvent.click(trigger);expect(body).not.toHaveAttribute('inert');expect(screen.getByRole('button',{name:'Nouns'})).toBeVisible();
 fireEvent.click(trigger);expect(body).toHaveAttribute('inert');expect(body).toHaveAttribute('aria-hidden','true');
});

test.each([
 ['word-to-definition','lucide-arrow-right'],
 ['definition-to-word','lucide-arrow-left'],
] as const)('direction card and exercise summary use the same %s arrow',(mode,icon)=>{
 const p=props();render(<ApprovedTrainingBuilder {...p} draft={{...p.draft,modes:[mode]}} scenarios={[{value:'understanding',label:'Words',modes:['word-to-definition','definition-to-word']} as never]}/>);
 const header=screen.getByRole('button',{name:/^Exercises /});
 expect(header.querySelector(`svg.${icon}`)).not.toBeNull();
 fireEvent.click(header);
 const label=mode==='word-to-definition'?'Direct':'Reverse';
 const card=screen.getByRole('button',{name:new RegExp(`^${label}`)});
 expect(card.querySelector(`svg.${icon}`)).not.toBeNull();
});
test.each([['learning','lucide-book-open-check','Learning only'],['all','lucide-library-big','All words']] as const)('source word icon matches its option for %s',(status,icon,label)=>{
 const p=props();render(<ApprovedTrainingBuilder {...p} draft={{...p.draft,family:'idiom',sourceWordStatus:status}}/>);
 const header=screen.getByRole('button',{name:/^Exercises /});
 expect(header).toHaveAccessibleName(new RegExp(`Source words: ${label}`));
 expect(header.querySelector(`svg.${icon}`)).not.toBeNull();
 fireEvent.click(header);
 expect(within(screen.getByRole('group',{name:'Source words'})).getByRole('button',{name:label}).querySelector(`svg.${icon}`)).not.toBeNull();
});
test('both directions have a compact two-way icon and preserve a spoken description',()=>{
 const p=props();render(<ApprovedTrainingBuilder {...p} draft={{...p.draft,modes:['word-to-definition','definition-to-word']}}/>);
 const header=screen.getByRole('button',{name:/^Exercises /});
 expect(header).toHaveAccessibleName(/Direct \+ Reverse/);
 expect(header.querySelector('svg.lucide-arrow-left-right')).not.toBeNull();
});

test('filter summaries use local abbreviations while keeping full names accessible and reporting the frequency profile',()=>{
 const p=props();const draft={...p.draft,partOfSpeech:['zn','ww'] as ('zn'|'ww')[],vocabulary:{mode:'frequency' as const,profile:'written' as const,from:200,to:300,meanings:'all' as const,materialKinds:[]}};
 render(<ApprovedTrainingBuilder {...p} draft={draft}/>);
 const filters=screen.getByRole('button',{name:/^Filters /});
 expect(filters).toHaveAccessibleName(/Nouns · Verbs · Written language · 200–300/);
 const heading=filters.closest('[class*="controlledHeader"]')!;
 expect(heading.querySelector('[title] [aria-hidden="true"]')).toHaveTextContent('n. · v. · 200–300');
 expect(heading.querySelector('[title] svg.lucide-file-text')).not.toBeNull();
 fireEvent.click(filters);
 const parts=screen.getByRole('button',{name:/^Part of speech /});expect(parts).toHaveAccessibleName(/Nouns · Verbs/);
 expect(parts.querySelector('[aria-hidden="true"]')).toHaveTextContent('n. · v.');
});


test.each([['word','Words · All parts of speech'],['other','Phrases'] ] as const)('filter summary shows the selected entry type: %s',(kind,expected)=>{
 const p=props();const draft={...p.draft,vocabulary:{mode:'all' as const,profile:'spoken' as const,from:1,to:100,meanings:'all' as const,materialKinds:[kind]}};
 render(<ApprovedTrainingBuilder {...p} draft={draft}/>);
 const filters=screen.getByRole('button',{name:/^Filters /});
 expect(filters).toHaveAccessibleName(`Filters ${expected}`);
 expect(filters.closest('[class*="controlledHeader"]')!.querySelector('[title] [aria-hidden="true"]')).toHaveTextContent(expected);
});

test("a narrowed collection displays its conditions and clears them without changing the source", () => {
  const p = props();
  const draft = {...p.draft,listValue:"user:75600000-0000-4000-8000-000000000001",
    librarySelection:{query:"",category:"headwords" as const,languageCode:"nl",progress:"remaining" as const,contains:"fiets"}};
  render(<ApprovedTrainingBuilder {...p} draft={draft}/>);
  fireEvent.click(document.querySelector<HTMLButtonElement>('[data-builder-section="filters"]')!);
  const scope = screen.getByText(/^Remaining · fiets/);
  fireEvent.click(within(scope).getByRole("button"));
  expect(p.onDraftChange.mock.calls[0][0](draft)).toEqual({
    ...draft, librarySelection:{query:"",category:"headwords",languageCode:"nl"},
  });
});
