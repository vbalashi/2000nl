import React from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {beforeEach,expect,test,vi} from 'vitest';
const mock=vi.hoisted(()=>({hook:vi.fn(),save:vi.fn(),check:vi.fn(),draft:vi.fn(),reload:vi.fn()}));
vi.mock('@/lib/collections/sharing/ownNoteClient',()=>({readOwnNote:vi.fn(async()=>({state:'ready',note:{entryId:'entry',revision:'0',notes:null}}))}));
vi.mock('@/components/library/notes/useOwnNoteEditor',()=>({useOwnNoteEditor:mock.hook}));
vi.mock('@/components/practice/ui/DialogSurface',()=>({DialogSurface:({children}:{children:React.ReactNode})=><div role="dialog">{children}</div>}));
import {OwnNoteEditor} from '@/components/library/notes/OwnNoteEditor';
const props={userId:'reader',entryId:'entry',locale:'en' as const,onClose:vi.fn(),onSaved:vi.fn()};
const state={key:'key',status:'editing',draft:'Draft',base:{notes:null,revision:'0'},server:null,sent:null};
beforeEach(()=>{sessionStorage.clear();vi.clearAllMocks();mock.hook.mockReturnValue({state,setDraft:mock.draft,save:mock.save,check:mock.check,reload:mock.reload,valid:true,dirty:true,discard:vi.fn()});});
test('dirty cancellation confirms before discarding the draft',()=>{
 render(<OwnNoteEditor {...props}/>);expect(screen.queryByRole('dialog')).not.toBeInTheDocument();expect(screen.getByRole('region')).toContainElement(screen.getByRole('textbox'));fireEvent.click(screen.getByRole('button',{name:'Cancel'}));expect(props.onClose).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'Keep editing'}));expect(screen.getByRole('textbox')).toHaveValue('Draft');
 fireEvent.click(screen.getByRole('button',{name:'Cancel'}));fireEvent.click(screen.getByRole('button',{name:'Discard'}));expect(props.onClose).toHaveBeenCalledOnce();expect(mock.save).not.toHaveBeenCalled();
});
test('conflict displays current text separately from editable draft and overwrite is explicit',()=>{
 mock.hook.mockReturnValue({state:{...state,status:'conflict',server:{notes:'Server text'}},setDraft:mock.draft,save:mock.save,valid:true,dirty:true,discard:vi.fn()});render(<OwnNoteEditor {...props}/>);
 expect(screen.getByText('Server text')).toBeInTheDocument();expect(screen.getByRole('textbox')).toHaveValue('Draft');fireEvent.click(screen.getByRole('button',{name:'Save my version'}));expect(mock.save).toHaveBeenCalledWith(true);
});
test('lost acknowledgement offers only read-only checking, never a second save',()=>{
 mock.hook.mockReturnValue({state:{...state,status:'uncertain'},check:mock.check,valid:true,dirty:true,discard:vi.fn()});render(<OwnNoteEditor {...props}/>);expect(screen.getByRole('textbox')).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Check result'}));expect(mock.check).toHaveBeenCalledOnce();expect(mock.save).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'Cancel'})).not.toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Cancel'}));expect(props.onClose).toHaveBeenCalledOnce();
});
test('confirmed result notifies parent once, which refreshes the existing article',()=>{
 mock.hook.mockReturnValue({state:{...state,status:'saved'},valid:true,dirty:false});const view=render(<OwnNoteEditor {...props}/>);view.rerender(<OwnNoteEditor {...props}/>);expect(props.onSaved).toHaveBeenCalledOnce();
});

test('closing corrupt recovery keeps typed note behind the normal discard confirmation',async()=>{
 sessionStorage.setItem('2000nl.own-note-draft.v1.reader.entry','broken');render(<OwnNoteEditor {...props}/>);
 await screen.findByRole('button',{name:'Clear local record'});fireEvent.click(screen.getByRole('button',{name:'Close'}));
 expect(props.onClose).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'Keep editing'})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Keep editing'}));expect(screen.getByRole('textbox')).toHaveValue('Draft');expect(mock.save).not.toHaveBeenCalled();
});

test('adds an assistant reply to the loaded note once and leaves the write to Save', () => {
  const view = render(<OwnNoteEditor {...props} appendText="Explanation"/>);
  view.rerender(<OwnNoteEditor {...props} appendText="Explanation"/>);
  expect(mock.draft).toHaveBeenCalledOnce();
  expect(mock.draft).toHaveBeenCalledWith('Draft\n\nExplanation');
  expect(mock.save).not.toHaveBeenCalled();
});

test('does not append a sentence already present as a line in the personal note', () => {
  mock.hook.mockReturnValue({
    state: { ...state, draft: 'My first note.\r\n\r\nWe zitten samen op de bank.\r\nAnother line.' },
    setDraft: mock.draft, save: mock.save, valid: true, dirty: false,
  });
  render(<OwnNoteEditor {...props} appendText="We zitten samen op de bank." />);
  expect(mock.draft).not.toHaveBeenCalled();
});

test('failed opening reports a read error and retries the read',()=>{
 mock.hook.mockReturnValue({state:{...state,status:'error',draft:'',base:null},reload:mock.reload,save:mock.save,valid:true,dirty:false});
 render(<OwnNoteEditor {...props} locale="ru"/>);
 expect(screen.getByRole('alert')).toHaveTextContent('Не удалось загрузить личную заметку.');
 fireEvent.click(screen.getByRole('button',{name:'Обновить'}));
 expect(mock.reload).toHaveBeenCalledOnce();
 expect(mock.save).not.toHaveBeenCalled();
});

test('when note writes are disabled the editor explains the rejection and keeps the text editable', () => {
  mock.hook.mockReturnValue({state:{...state,writesDisabled:true},save:mock.save,valid:true,dirty:true});
  render(<OwnNoteEditor {...props}/>);
  expect(screen.getByRole('alert')).toHaveTextContent('Saving notes is temporarily turned off.');
  expect(screen.getByRole('textbox')).toBeEnabled();
  expect(screen.getByRole('textbox')).toHaveValue('Draft');
  expect(screen.queryByRole('button',{name:'Check result'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Save'}));
  expect(mock.save).toHaveBeenCalledOnce();
});

test("Back asks before discarding a draft and another Back keeps editing", async () => {
  await waitFor(() => expect(history.state?.__backLayer).toBeUndefined());
  history.pushState({}, "", "/?destination=library");
  render(<OwnNoteEditor {...props}/>);
  await waitFor(() => expect(history.state?.__backLayer).toBe(1));
  history.back();
  expect(await screen.findByRole("button", {name:"Keep editing"})).toBeVisible();
  history.back();
  expect(await screen.findByRole("textbox")).toHaveValue("Draft");
  expect(props.onClose).not.toHaveBeenCalled();
  expect(mock.save).not.toHaveBeenCalled();
  expect(location.search).toBe("?destination=library");
});
