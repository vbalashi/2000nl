import { useState, type ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SharedResourceInvitation } from "@/components/library/sharing/SharedResourceInvitation";
import { SharedLabelGroups } from "@/components/library/sharing/SharedLabelGroups";
import { UnsubscribeCollection } from "@/components/library/sharing/ReceivedCollectionActions";
import { LabelAudienceConfirmation } from "@/components/library/sharing/LabelAudienceConfirmation";
import { CollectionCompositionConfirmation } from "@/components/library/sharing/CollectionCompositionConfirmation";
import { LabelSharingDialog } from "@/components/library/sharing/LabelSharingDialog";
import { OwnedCollectionSharingView } from "@/components/library/sharing/OwnedCollectionSharing";

const api = vi.hoisted(() => ({preview: vi.fn(), write: vi.fn()}));
vi.mock("@/lib/collections/sharing/labelSharingClient", () => ({
  previewSharedResource: api.preview,
  createLabelShareIntent: api.write, executeLabelShareIntent: api.write, reconcileLabelShareIntent: api.write,
  readCollectionAccessPaths: async () => ({directSubscription: true, groups: [{name: "Group A"}]}),
}));
vi.mock("@/lib/collections/sharing/shareCommandClient", () => ({
  previewCollectionShare: async () => ({name: "Lesson", entryCount: 1, alreadyAdded: false, samples: []}),
  createShareIntent: api.write, executeShareIntent: api.write, reconcileShareIntent: api.write,
}));

const collectionId = "75600000-0000-4000-8000-000000000001";
const labelId = "75600000-0000-4000-8000-000000000002";
const planId = "75600000-0000-4000-8000-000000000003";
const code = "0123456789ABCDEFGHJKMNPQRS";
const group = {labelId, name: "Group A", collectionCount: 2};
const row = {id: collectionId, name: "Lesson"};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("No network in sharing tests")));
  vi.stubEnv("NEXT_PUBLIC_LABEL_SHARING_ENABLED", "true");
});
afterEach(() => {
  expect(api.write).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function mount(surface: (close: () => void) => ReactNode) {
  function Host() {
    const [open, setOpen] = useState(true);
    return open ? surface(() => setOpen(false)) : <p>Returned to library</p>;
  }
  return render(<Host />);
}

async function back() {
  await waitFor(() => expect(history.state?.__backLayer).toBeTruthy());
  await act(async () => {
    const popped = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), {once: true}));
    history.back();
    await popped;
  });
}
async function dismiss() {
  await back();
  expect(screen.getByText("Returned to library")).toBeVisible();
  expect(history.state?.__backLayer).toBeFalsy();
}

test.each(["collection", "label"])("Back from %s preview never accepts its invitation", async kind => {
  api.preview.mockResolvedValue({kind, preview: {...group, alreadyAdded: false, role: null}});
  mount(close => <SharedResourceInvitation userId="reader" code={code} locale="en" onClose={close}
    onOpen={api.write} onOpenLabel={api.write} onConfirmed={api.write}/>);
  await screen.findByRole("heading", {name: kind === "collection" ? row.name : group.name});
  await dismiss();
});

test("Back cancels direct unsubscribe while group access remains", async () => {
  mount(close => <UnsubscribeCollection userId="reader" row={row} locale="en" onClose={close} onDone={api.write}/>);
  expect(await screen.findByText(/Group A/)).toBeVisible();
  await dismiss();
});

test("Back cancels leaving a shared group and keeps the group row", async () => {
  render(<SharedLabelGroups userId="reader" groups={[group]} locale="en" view="received"
    onChanged={api.write} onOpenCollection={api.write}/>);
  fireEvent.click(screen.getByRole("button", {name: /More actions: Group A/}));
  fireEvent.click(screen.getByRole("menuitem", {name: "Remove from my library"}));
  expect(screen.getByRole("dialog")).toBeVisible();
  await back();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", {name: group.name})).toBeVisible();
  expect(history.state?.__backLayer).toBeFalsy();
});

test.each(["added", "removed"])("Back cancels label audience changes (%s) without granting or revoking access", async kind => {
  const change = [{userId: "reader", collectionId}];
  const delta = {added: kind === "added" ? change : [], removed: kind === "removed" ? change : [], pathsChanged: true};
  const plan = {planId, audienceRevision: "a".repeat(64), copyRequired: false, delta};
  mount(cancel => <LabelAudienceConfirmation locale="en" collections={[{...row, type: "user"}]}
    onConfirm={api.write} onCheck={api.write} controller={{
      state: {status: "awaiting", userId: "owner", error: null, planId, plan},
      preparedOperation: null, preparedRevision: null, hasPending: false,
      save: api.write, confirm: api.write, check: api.write, resume: api.write, cancel,
    }}/>);
  expect(screen.getByRole("listitem")).toHaveTextContent("Lesson · 1 subscriber");
  await dismiss();
});

test.each(["delete", "remove"] as const)("Back cancels a shared collection change (%s) with an audience", async action => {
  const audience = [{userId: "reader", paths: [{kind: "label" as const, rootId: labelId, lifetime: planId}]}];
  mount(cancel => <CollectionCompositionConfirmation locale="en" collectionName={row.name} controller={{
    state: {key: "owner", status: "awaiting", userId: "owner", collectionId, error: null,
      plan: {planId, collectionId, action, audience}, intent: {userId: "owner", collectionId, planId, action}},
    save: api.write, confirm: api.write, check: api.write, resume: api.write, cancel,
  }}/>);
  expect(screen.getByRole("dialog")).toHaveTextContent("Subscribers affected: 1");
  await dismiss();
});

for (const kind of ["collection", "label"]) {
  test.each(["Replace link", "Close shared access", "Create view-only link"])(
    kind + " management — Back cancels %s before dismissing the dialog", async action => {
      const isOpen = action !== "Create view-only link";
      const data = {isOpen, revision: 1, invitationCode: isOpen ? code : null, subscriberCount: 2};
      mount(close => kind === "collection"
        ? <OwnedCollectionSharingView userId="owner" collectionId={collectionId} locale="en" name="Lesson"
            onClose={close} controller={{state: {key: "owner", status: "ready", data: {...data, collectionId}},
              rejection: null, run: api.write, refresh: api.write}}/>
        : <LabelSharingDialog name="Group A" locale="en" onClose={close} controller={{
            status: "ready", data: {...data, labelId}, run: api.write, refresh: api.write, reconcile: api.write, retry: api.write}}/>);
      if (isOpen) fireEvent.click(screen.getByRole("button", {name: "More actions"}));
      fireEvent.click(screen.getByRole(isOpen ? "menuitem" : "button", {name: action}));
      expect(screen.getByRole("button", {name: "Confirm"})).toBeVisible();
      await back();
      expect(screen.queryByRole("button", {name: "Confirm"})).toBeNull();
      expect(screen.getByRole("dialog")).toBeVisible();
      await dismiss();
    },
  );
}

test.each(["confirming", "checking"] as const)("Back cannot interrupt an audience change while %s", async status => {
  function Audience({busy}: {busy: boolean}) {
    const [open, setOpen] = useState(true);
    return open ? <LabelAudienceConfirmation locale="en" collections={[]} onConfirm={api.write}
      onCheck={api.write} controller={{
        state: {status: busy ? status : "uncertain", userId: "owner", error: null, planId, plan: null},
        preparedOperation: null, preparedRevision: null, hasPending: true,
        save: api.write, confirm: api.write, check: api.write, resume: api.write, cancel: () => setOpen(false),
      }}/> : <p>Returned to library</p>;
  }
  const view = render(<Audience busy/>);
  expect(screen.getByRole("button", {name: "Cancel"})).toBeDisabled();
  await back();
  expect(screen.getByRole("dialog")).toBeVisible();
  view.rerender(<Audience busy={false}/>);
  await dismiss();
});
