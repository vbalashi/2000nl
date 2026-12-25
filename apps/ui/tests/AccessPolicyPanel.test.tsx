import React from "react";
import {cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, expect, test, vi} from "vitest";
import {AccessPolicyPanel} from "@/components/admin/AccessPolicyPanel";

const base = {commercialEnabled:true, guestsEnabled:true, dailyLimit:20, gameDailyLimit:20, version:1};
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

test("editing the game cap preserves the training cap and guest admission",async()=>{
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(base))
    .mockResolvedValueOnce(Response.json({...base,gameDailyLimit:8,version:2}));
  vi.stubGlobal("fetch",fetcher);
  render(<AccessPolicyPanel/>);
  const games = await screen.findByLabelText(/Игровых вопросов/);
  expect(games).toHaveValue(20);
  fireEvent.change(games,{target:{value:"8"}});
  fireEvent.click(screen.getByRole("button",{name:"Сохранить лимиты"}));
  await waitFor(()=>expect(screen.getByRole("status")).toHaveTextContent("Версия 2"));
  expect(JSON.parse(fetcher.mock.calls[1][1].body).patch).toEqual({gameDailyLimit:8});
  expect(screen.getByLabelText(/Упражнений/)).toHaveValue(20);
  expect(games).toHaveValue(8);
});

test("self-hosted mode hides both Free settings",async()=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(Response.json({...base,commercialEnabled:false})));
  render(<AccessPolicyPanel/>);
  await screen.findByRole("status");
  expect(screen.queryByRole("spinbutton")).toBeNull();
});

test("an admin can turn off one daily cap without changing the other", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(base))
    .mockResolvedValueOnce(Response.json({...base,dailyLimit:null,version:2}));
  vi.stubGlobal("fetch",fetcher);
  render(<AccessPolicyPanel/>);
  fireEvent.change(await screen.findByLabelText(/Упражнений/),{target:{value:""}});
  fireEvent.click(screen.getByRole("button",{name:"Сохранить лимиты"}));
  await screen.findByText("Лимит упражнений отключён");
  expect(JSON.parse(fetcher.mock.calls[1][1].body).patch).toEqual({dailyLimit:null});
  expect(screen.getByLabelText(/Игровых вопросов/)).toHaveValue(20);
});
