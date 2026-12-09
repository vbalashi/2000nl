import React from 'react';
import {act,cleanup,render,screen} from '@testing-library/react';
import {afterEach,expect,test,vi} from 'vitest';
import {TrainingSessionProgress} from '@/components/training/v2/TrainingSessionProgress';
import {parseTrainingInteractions} from '@/lib/preferences/trainingInteractions';
afterEach(cleanup);
const planned={kind:'planned' as const,position:7,total:15,fraction:7/15};
test('oversized legacy plans do not sample several cards into one dot',()=>{
 const {container}=render(<TrainingSessionProgress presentation={{...planned,total:2000,fraction:7/2000}} language="ru" variant="dots"/>);
 expect(container.querySelectorAll("span")).toHaveLength(1);
 expect(screen.getByRole("progressbar")).toHaveAttribute("data-variant","line");
});
test('off and infinite sessions render no progress region',()=>{
 const {rerender,container}=render(<TrainingSessionProgress presentation={planned} language="en" variant="off"/>);
 expect(container).toBeEmptyDOMElement();
 rerender(<TrainingSessionProgress presentation={{kind:'ordinal',position:99}} language="en" variant="wave"/>);
 expect(container).toBeEmptyDOMElement();
});
test('reduced motion snaps to the accepted position and wave follows its path',()=>{
 const match=vi.spyOn(window,'matchMedia').mockReturnValue({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()} as unknown as MediaQueryList);
 const {rerender,container}=render(<TrainingSessionProgress presentation={planned} language="en" variant="wave"/>);
 rerender(<TrainingSessionProgress presentation={{...planned,position:10,fraction:10/15}} language="en" variant="wave"/>);
 expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow','10');
 expect(container.querySelectorAll('path')[1]).toHaveAttribute('stroke-dasharray',`${10/14} 1`);
 match.mockRestore();
});
test('progress preferences accept all three modes and recover invalid legacy values',()=>{
 for(const progressAnimation of ['off','dots','wave']) expect(parseTrainingInteractions({progressAnimation}).progressAnimation).toBe(progressAnimation);
 expect(parseTrainingInteractions({progressAnimation:true}).progressAnimation).toBe('dots');
});

test('dots land on a mark instead of stopping partway through a jump',()=>{
 const {container}=render(<TrainingSessionProgress presentation={{...planned,position:6,fraction:6/15}} language="en" variant="dots"/>);
 const marks=Array.from(container.querySelectorAll('span'));
 const runner=marks.pop()!;
 expect(marks.some(mark=>mark.style.left===runner.style.left && mark.style.top===runner.style.top)).toBe(true);
});

test('the straight thread ends at the current dot',()=>{
 const {container}=render(<TrainingSessionProgress presentation={planned} language="en" variant="dots"/>);
 expect(Number(container.querySelector('line')?.getAttribute('x2'))).toBeCloseTo(7 * 314 / 14);
});

test.each(['dots','wave'] as const)('%s highlights the destination only when the bead arrives', variant => {
 const match = vi.spyOn(window, 'matchMedia').mockReturnValue({
  matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
 } as unknown as MediaQueryList);
 const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
 let frame!: FrameRequestCallback;
 const animation = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
  frame = callback;
  return 1;
 });
 try {
  const view = (position: number) => <TrainingSessionProgress
   presentation={{kind:'planned',position,total:22,fraction:position/22}} language="en" variant={variant}
  />;
  const {container,rerender} = render(view(14));
  const marks = container.querySelectorAll<HTMLElement>('[data-progress-mark]');
  const bead = container.querySelector<HTMLElement>('span:last-child')!;
  const origin = marks[14];
  const destination = marks[15];
  expect(parseFloat(bead.style.left)).toBeCloseTo(parseFloat(origin.style.left));

  rerender(view(15));
  act(() => frame(465));
  expect(parseFloat(bead.style.left)).toBeGreaterThan(parseFloat(origin.style.left));
  expect(parseFloat(bead.style.left)).toBeLessThan(parseFloat(destination.style.left));
  expect(origin.style.opacity).toBe('0.48');
  expect(destination.style.opacity).toBe('0.15');
  if (variant === 'dots') {
   const threadEnd = Number(container.querySelector('line')?.getAttribute('x2'));
   expect(threadEnd).toBeCloseTo(parseFloat(bead.style.left) * 314 / 100);
   expect(threadEnd).toBeGreaterThan(parseFloat(origin.style.left) * 314 / 100);
  }

  act(() => frame(620));
  expect(parseFloat(bead.style.left)).toBeCloseTo(parseFloat(destination.style.left));
  expect(parseFloat(bead.style.top)).toBeCloseTo(parseFloat(destination.style.top));
  expect(destination.style.opacity).toBe('0.48');
 } finally {
  animation.mockRestore();
  clock.mockRestore();
  match.mockRestore();
 }
});

test.each([4,6])('twenty-card plan has one dot per card and %i completed marks', completed=>{
 const {container}=render(<TrainingSessionProgress presentation={{kind:'planned',position:completed,total:20,fraction:completed/20}} language="en" variant="dots"/>);
 const marks=Array.from(container.querySelectorAll('span')).slice(0,-1);
 expect(marks).toHaveLength(20);
 expect(marks.filter(mark=>mark.style.opacity==='0.48')).toHaveLength(completed + 1);
 expect(Number(container.querySelector('line')?.getAttribute('x2'))).toBeCloseTo(completed * 314 / 19);
 expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow',String(completed));
});

test.each([20,30,40,50])('straight progress at %i cards', total=>{
 const {container}=render(<TrainingSessionProgress presentation={{kind:'planned',position:6,total,fraction:6/total}} language="en" variant="dots"/>);
 const marks=Array.from(container.querySelectorAll('span'));
 expect(marks).toHaveLength(total<=30?total+1:1);
 expect(marks.every(mark=>mark.style.top==='8px')).toBe(true);
 if(total>30)expect(marks[0].style.left).toBe(`${6/(total-1)*100}%`);
});

// The same renderer powers live sessions and Appearance previews.
test.each(['dots','wave'] as const)('%s uses exact marks through 30 and continuous progress from 31', variant=>{
 const {container,rerender}=render(<TrainingSessionProgress presentation={{kind:'planned',position:6,total:30,fraction:6/30}} language="en" variant={variant}/>);
 const marks=Array.from(container.querySelectorAll<HTMLElement>('[data-progress-mark]'));
 expect(marks).toHaveLength(30);
 expect(marks.filter(mark=>mark.style.opacity==='0.48')).toHaveLength(7);
 const runner=container.querySelectorAll('span')[30];
 expect(runner.style.left).toBe(marks[6].style.left);
 expect(runner.style.top).toBe(marks[6].style.top);
 if(variant==='wave') expect(new Set(marks.map(mark=>mark.style.top)).size).toBeGreaterThan(2);
 rerender(<TrainingSessionProgress presentation={{kind:'planned',position:6,total:31,fraction:6/31}} language="en" variant={variant}/>);
 expect(container.querySelectorAll('[data-progress-mark]')).toHaveLength(0);
 expect(container.querySelectorAll('span')).toHaveLength(1);
 expect(container.querySelectorAll('path')[1]).toHaveAttribute('stroke-dasharray',`${6/30} 1`);
 expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuemax','31');
});


test.each([1, 2, 15])('current card is highlighted independently of completed answers (%i cards)', total => {
 const match=vi.spyOn(window,'matchMedia').mockReturnValue({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()} as unknown as MediaQueryList);
 const {container, rerender} = render(<TrainingSessionProgress presentation={{kind:'planned',position:0,total,fraction:0}} language="en" variant="dots"/>);
 const check = (completed: number, highlighted: number) => {
  expect(Array.from(container.querySelectorAll<HTMLElement>('[data-progress-mark]')).filter(mark => mark.style.opacity === '0.48')).toHaveLength(highlighted);
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', String(completed));
 };
 check(0, 1);
 rerender(<TrainingSessionProgress presentation={{kind:'planned',position:total,total,fraction:1}} language="en" variant="dots"/>);
 check(total, total);
 match.mockRestore();
});
