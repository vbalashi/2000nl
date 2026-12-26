import React from "react";
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { YouTubeActivityFilter } from "@/components/training/pilot/YouTubeActivityFilter";
import { authenticatedJsonHeaders } from "@/lib/platform/platformV2Http";
import { trainingSourceOption } from "@/lib/training/youtubeSources";

vi.mock("@/lib/platform/platformV2Http", () => ({ authenticatedJsonHeaders: vi.fn(async () => ({})) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const sources = [
  { value: "source:one", label: "Video A", youtubeId: "00000000001" },
  { value: "source:two", label: "Video B", youtubeId: "00000000002" },
  { value: "source:other", label: "Video C", youtubeId: "00000000003" },
  { value: "source:removed", label: "00000000004", youtubeId: "00000000004" },
  { value: "source:private", label: "private" },
];
const props = { sources, selected: "all", visible: true, locale: "en" as const, ownerId: "owner", onChange: vi.fn() };

test("only recognizes YouTube activity and uses existing titles or a clean external ID", () => {
  const item = { sourceId: "one", label: "private", externalId: "00000000001", kind: "youtube_video", eventCount: 1 };
  expect(trainingSourceOption(item)).toEqual({ value: "source:one", label: item.externalId, youtubeId: item.externalId });
  expect(trainingSourceOption({...item, title: "  Dutch\nclass  "}).label).toBe("Dutch class");
  expect(trainingSourceOption({...item, kind: "web"}).youtubeId).toBeUndefined();
  expect(trainingSourceOption({...item, externalId: "https://example.test/"}).youtubeId).toBeUndefined();
});

test("opening and selecting need no label lookup, explicit lookup groups by channel and supports title, handle and ID search", async () => {
  const request = vi.fn(async () => Response.json({
    one: { title: "Tour", channelId: "@news", channel: "News" },
    two: { title: "Coast", channelId: "@news", channel: "News" },
    other: { title: "Weather", channelId: "@other", channel: "News" },
  }));
  vi.stubGlobal("fetch", request);
  render(<YouTubeActivityFilter {...props}/>);
  const disclosure = screen.getByText("YouTube", { selector: "summary" });
  fireEvent.click(disclosure);
  fireEvent.click(screen.getByRole("button", {name: /Video A/}));
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Load channel names" }));
  await screen.findByRole("button", { name: /Tour/ });
  expect(request).toHaveBeenCalledWith("/api/training/youtube-labels", expect.objectContaining({
    method: "POST", body: JSON.stringify(["one","two","other","removed"]),
  }));
  expect(authenticatedJsonHeaders).toHaveBeenCalledWith("owner");
  const groups = screen.getAllByRole("group", { name: "News" });
  expect(groups).toHaveLength(2);
  expect(within(groups[0]).getByRole("button", { name: /Coast/ })).toBeVisible();
  expect(within(groups[1]).getByRole("button", { name: /Weather/ })).toBeVisible();
  expect(screen.queryByText("private")).toBeNull();
  const search = (value:string) => fireEvent.change(screen.getByRole("searchbox"), {target: {value}});
  search("@OTHER");
  expect(screen.queryByText("Tour")).toBeNull();
  expect(screen.getByText("Weather")).toBeVisible();
  search("coast");
  expect(screen.getByText("Coast")).toBeVisible();
  search("00000000004");
  fireEvent.click(screen.getByRole("button", { name: "00000000004" }));
  search("missing");
  expect(screen.getByText("No matching videos")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "YouTube" }));
  fireEvent.click(screen.getByRole("button", { name: "All" }));
  expect(props.onChange.mock.calls).toEqual([["source:one"], ["source:removed"], ["kind:youtube"], ["all"]]);
  fireEvent.click(disclosure);
  fireEvent.click(disclosure);
  expect(request).toHaveBeenCalledTimes(1);
});

test("shows distinct start-learning words for the selected video only and pages on demand", async () => {
  const item = (id: string, clickedForm: string) => ({ action: "start-learning", entry: { id }, selection: { clickedForm }, source: { id: "one" } });
  const request = vi.fn(async (url: string) => {
    const params = new URL(url, "https://example.test").searchParams;
    expect(params.get("action")).toBe("start-learning");
    expect(params.get("sourceId")).toBe("one");
    if (params.get("cursor")) return Response.json({ items: [item("a", "ouder"), item("b", "kat")] });
    return Response.json({ items: [item("a", "ouderwets"), {...item("c","other"),source:{id:"other"}}], nextCursor: "page2" });
  });
  vi.stubGlobal("fetch", request);
  const { rerender } = render(<YouTubeActivityFilter {...props} visible={false} selected="source:one"/>);
  expect(request).not.toHaveBeenCalled();
  rerender(<YouTubeActivityFilter {...props} selected="source:one"/>);
  fireEvent.click(await screen.findByRole("button", {name:"Show more"}));
  expect(await screen.findByText("ouderwets · kat")).toBeVisible();
  expect(request).toHaveBeenCalledTimes(2);
  rerender(<YouTubeActivityFilter {...props} selected="kind:youtube"/>);
  expect(screen.queryByText(/ouderwets/)).toBeNull();
});

test("account transition cancels metadata work, failures leave direct selection available", async () => {
  const request = vi.fn(async () => new Response(null, {status: 503}));
  vi.stubGlobal("fetch",request);
  const {rerender} = render(<YouTubeActivityFilter key="owner" {...props} selected="kind:youtube"/>);
  fireEvent.click(screen.getByRole("button", { name: "Load channel names" }));
  expect(await screen.findByText(/Some titles/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:/Video B/}));
  expect(props.onChange).toHaveBeenCalledWith("source:two");
  fireEvent.click(screen.getByRole("button", { name: "Load channel names" }));
  rerender(<YouTubeActivityFilter {...props} key="other" ownerId="other"/>);
  expect(screen.queryByText(/Some titles/)).toBeNull();
});

test("search restricts the requested sources and remains clearable when the catalog shrinks", async () => {
  const request = vi.fn(async () => Response.json({}));
  vi.stubGlobal("fetch", request);
  const {rerender} = render(<YouTubeActivityFilter {...props} selected="kind:youtube" />);
  fireEvent.change(screen.getByRole("searchbox"), {target: {value:"Video A"}});
  fireEvent.click(screen.getByRole("button", {name:"Load channel names"}));
  await screen.findByText(/Some titles/);
  expect(request).toHaveBeenCalledWith("/api/training/youtube-labels", expect.objectContaining({body:'["one"]'}));
  rerender(<YouTubeActivityFilter {...props} selected="kind:youtube" sources={[sources[1]]}/>);
  fireEvent.change(screen.getByRole("searchbox"), {target:{value:""}});
  expect(screen.getByRole("button", {name:/Video B/})).toBeVisible();
  expect(screen.queryByText(/Some titles/)).toBeNull();
});
