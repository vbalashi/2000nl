import React, {StrictMode, useState} from "react";
import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {expect, test, vi} from "vitest";
import {BackLayerScope, runAfterBackLayers, useBackLayer, useBackLayerHistory} from "@/components/navigation/useBackLayer";
import {DialogSurface} from "@/components/practice/ui/DialogSurface";

const atDepth = (expected:number) => waitFor(() => expect(history.state?.__backLayer ?? 0).toBe(expected));
const back = async () => act(async () => {
  await new Promise<void>(resolve => {
    window.addEventListener("popstate", () => resolve(), {once:true});
    history.back();
  });
});

test("a reload with no surviving overlays drains orphaned entries before the next navigation", async () => {
  history.replaceState({custom:"kept"}, "", "/?destination=library");
  history.pushState({custom:"kept", __backLayer:1}, "", location.href);
  history.pushState({custom:"kept", __backLayer:2}, "", location.href);
  function Reloaded() {useBackLayerHistory(); return null;}
  render(<Reloaded/>);
  const next = vi.fn();
  runAfterBackLayers(next);
  await atDepth(0);
  expect(next).toHaveBeenCalledOnce();
  expect(history.state).toEqual({custom:"kept"});
});

function Nested({visible = true}: {visible?: boolean}) {
  const [dialog, setDialog] = useState(true);
  const [menu, setMenu] = useState(false);
  return <BackLayerScope enabled={visible}>
    {dialog && <DialogSurface onDismiss={() => setDialog(false)}>
      <button onClick={() => setMenu(true)}>Open menu</button>
      {menu && <Menu close={() => setMenu(false)}/>}
    </DialogSurface>}
  </BackLayerScope>;
}

function Menu({close}: {close:()=>void}) {
  useBackLayer(true, close);
  return <button onClick={close}>Close menu</button>;
}

test("StrictMode, nested Back and native cancel release exactly one layer at a time", async () => {
  render(<StrictMode><Nested/></StrictMode>);
  await atDepth(1);
  fireEvent.click(screen.getByText("Open menu"));
  await atDepth(2);
  fireEvent(screen.getByRole("dialog"), new Event("cancel", {cancelable:true}));
  await atDepth(1);
  expect(screen.queryByText("Close menu")).toBeNull();
  fireEvent.click(screen.getByText("Open menu"));
  await atDepth(2);
  await back();
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.queryByText("Close menu")).toBeNull();
  await back();
  await atDepth(0);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.documentElement.style.overflow).toBe("");
});

test("hiding a mounted tab removes modality and releases every layer", async () => {
  const view = render(<Nested/>);
  fireEvent.click(screen.getByText("Open menu"));
  await atDepth(2);
  view.rerender(<Nested visible={false}/>);
  await atDepth(0);
  expect(document.querySelector("dialog")).toBeNull();
  expect(document.documentElement.style.overflow).toBe("");
});
