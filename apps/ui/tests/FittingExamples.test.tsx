import React from "react";
import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { FittingExamples } from "@/components/training/v2/FittingExamples";

test.each([
  [90, 1],   // the first example needs scrolling
  [169, 1],  // the second translation would be clipped
  [170, 2],
  [230, 3],
])("keeps the first example and only complete additional pairs at height %i", (height, count) => {
  const reading = document.createElement("div");
  reading.style.paddingBottom = "10px";
  Object.defineProperty(reading, "clientHeight", {value:height});
  const {container} = render(
    <FittingExamples reading={{current:reading}}>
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
