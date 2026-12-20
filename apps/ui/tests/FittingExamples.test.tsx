import React from "react";
import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { FittingExamples } from "@/components/training/v2/FittingExamples";

test.each([
  [90, 1, 0],   // the first example needs scrolling
  [169, 1, 0],  // the second translation would be clipped
  [170, 2, 0],
  [230, 3, 0],
  [230, 2, 60], // leave room for the full article action
])("keeps the first example and only complete additional pairs at height %i", (height, count, footerHeight) => {
  const footer = document.createElement("button");
  footer.getBoundingClientRect = () => new DOMRect(0,0,200,footerHeight);
  const reading = document.createElement("div");
  reading.style.paddingBottom = "10px";
  Object.defineProperty(reading, "clientHeight", {value:height});
  const {container} = render(
    <FittingExamples footer={{current:footer}} reading={{current:reading}}>
      {[100,160,220].map(bottom => (
        <div key={bottom} data-kind="example" ref={element => {
          if (element) element.getBoundingClientRect = () => new DOMRect(0,bottom-60,200,60);
        }}/>
      ))}
    </FittingExamples>,
  );
  expect(container.firstElementChild).toHaveAttribute("data-visible-examples", String(count));
  expect(Array.from(container.querySelectorAll<HTMLElement>("[data-kind=example]"), row => row.inert))
    .toEqual([false,count < 2,count < 3]);
});
