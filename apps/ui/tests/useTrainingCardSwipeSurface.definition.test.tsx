import React from 'react';
import { BilingualDefinition } from '@/components/training/v2/BilingualDefinition';
import {fireEvent, render, screen} from '@testing-library/react';
import {expect, test, vi} from 'vitest';
import {useTrainingCardSwipeSurface, type TrainingCardSwipeCommitOutcome} from '@/components/training/v2/useTrainingCardSwipeSurface';
function Surface({onCommit}:{onCommit:(value:string)=>Promise<TrainingCardSwipeCommitOutcome>}) {
 const surface=useTrainingCardSwipeSurface({enabled:true,busy:false,identity:'one',left:{value:'fail',label:'Fail',tintColor:'red',indicatorClass:''},right:{value:'good',label:'Good',tintColor:'green',indicatorClass:''},onCommit});
 return <div ref={surface.ref} data-testid="surface" onTouchStart={surface.onTouchStart} onTouchMove={surface.onTouchMove} onTouchEnd={surface.onTouchEnd} onTouchCancel={surface.onTouchCancel}><div data-testid="definition" data-definition-language-swipe="">text</div><div data-testid="elsewhere">other</div></div>;
}
test('definition gesture cannot grade, while a swipe elsewhere can',()=>{
 const commit=vi.fn().mockResolvedValue('accepted');render(<Surface onCommit={commit}/>);
 const wrapper=screen.getByTestId('surface');Object.defineProperty(wrapper,'offsetWidth',{value:300});
 const swipe=(element:HTMLElement)=>{fireEvent.touchStart(element,{touches:[{clientX:200,clientY:100}]});fireEvent.touchMove(element,{touches:[{clientX:40,clientY:100}]});fireEvent.touchEnd(element,{touches:[],changedTouches:[{clientX:40,clientY:100}]})};
 swipe(screen.getByTestId('definition'));expect(commit).not.toHaveBeenCalled();swipe(screen.getByTestId('elsewhere'));expect(commit).toHaveBeenCalledWith('fail');
});

test('neither navigation edge grades or captures a gesture, even without touchcancel', () => {
  const commit = vi.fn().mockResolvedValue('accepted');
  render(<Surface onCommit={commit} />);
  const wrapper = screen.getByTestId('surface');
  Object.defineProperty(wrapper, 'offsetWidth', { value: 300 });
  for (const x of [0, 24, window.innerWidth - 24, window.innerWidth - 1]) {
    const end = { clientX: x + (x <= 24 ? 180 : -180), clientY: 100 };
    fireEvent.touchStart(wrapper, { touches: [{ clientX: x, clientY: 100 }] });
    expect(fireEvent.touchMove(wrapper, { touches: [end], cancelable: true })).toBe(true);
    fireEvent.touchEnd(wrapper, { touches: [], changedTouches: [end] });
  }
  expect(commit).not.toHaveBeenCalled();
  fireEvent.touchStart(wrapper, { touches: [{ clientX: 60, clientY: 100 }] });
  fireEvent.touchMove(wrapper, { touches: [{ clientX: 240, clientY: 100 }] });
  fireEvent.touchEnd(wrapper);
  expect(commit).toHaveBeenCalledWith('good');
});

test('a language swipe must start inside the card, away from the screen edges', () => {
  const change = vi.fn();
  render(<BilingualDefinition enabled translated={false} motion={false} onChange={change}
    contentLanguage="nl" translationLanguage="en" interfaceLanguage="en"
    node={{ contentNodeId: 'n', parentContentNodeId: null, kind: 'definition', children: [], text: 'fiets', translation: 'bike' }} />);
  const definition = screen.getByTestId('bilingual-definition');
  for (const x of [6, window.innerWidth - 6, 150]) {
    fireEvent.touchStart(definition, {touches: [{clientX: x, clientY: 100}]});
    fireEvent.touchMove(definition, {touches: [{clientX: x < 10 ? x + 80 : x - 80, clientY: 100}]});
    fireEvent.touchEnd(definition);
  }
  expect(change).toHaveBeenCalledOnce();
  expect(change).toHaveBeenCalledWith(true);
});
