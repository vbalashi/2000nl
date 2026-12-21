import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {expect, test, vi} from 'vitest';
import {useTrainingCardSwipeSurface, type TrainingCardSwipeCommitOutcome} from '@/components/training/v2/useTrainingCardSwipeSurface';
function Surface({onCommit}:{onCommit:(value:string)=>Promise<TrainingCardSwipeCommitOutcome>}) {
 const surface=useTrainingCardSwipeSurface({enabled:true,busy:false,identity:'one',left:{value:'fail',label:'Fail',tintColor:'red',indicatorClass:''},right:{value:'good',label:'Good',tintColor:'green',indicatorClass:''},onCommit});
 return <div ref={surface.ref} data-testid="surface" onTouchStart={surface.onTouchStart} onTouchMove={surface.onTouchMove} onTouchEnd={surface.onTouchEnd} onTouchCancel={surface.onTouchCancel}><div data-testid="definition" data-definition-language-swipe="">text</div><div data-testid="elsewhere">other</div></div>;
}
test('definition gesture cannot grade, while a swipe elsewhere can',()=>{
 const commit=vi.fn().mockResolvedValue('queued');render(<Surface onCommit={commit}/>);
 const wrapper=screen.getByTestId('surface');Object.defineProperty(wrapper,'offsetWidth',{value:300});
 const swipe=(element:HTMLElement)=>{fireEvent.touchStart(element,{touches:[{clientX:200,clientY:100}]});fireEvent.touchMove(element,{touches:[{clientX:40,clientY:100}]});fireEvent.touchEnd(element,{touches:[],changedTouches:[{clientX:40,clientY:100}]})};
 swipe(screen.getByTestId('definition'));expect(commit).not.toHaveBeenCalled();swipe(screen.getByTestId('elsewhere'));expect(commit).toHaveBeenCalledWith('fail');
});
