import React, { useRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { User } from "@supabase/supabase-js";
import { beforeEach, expect, test, vi } from "vitest";
import type { AppDestination, ProgressLocation } from "@/components/navigation/appDestination";

let trainingMounts = 0;

vi.mock("@/components/training/TrainingScreen", () => ({
  TrainingScreen: ({
    destination,
    progress,
    onRequestDestination,
    onExitSettings,
    onReturnFromHistory,
    onNavigationBlockedChange,
  }: {
    destination?: AppDestination;
    progress: ProgressLocation;
    onRequestDestination?: (destination: AppDestination, progress?: ProgressLocation, mode?: "replace") => void;
    onExitSettings?: () => void;
    onReturnFromHistory?: () => void;
    onNavigationBlockedChange?: (blocked: boolean) => void;
  }) => {
    const mountNumber = useRef<number>();
    if (!mountNumber.current) {
      trainingMounts += 1;
      mountNumber.current = trainingMounts;
    }

    return (
      <div>
        <p>training mount {mountNumber.current}</p>
        <p>destination {destination ?? "unknown"}</p>
        {progress.goal && <p>words goal {progress.goal}</p>}
        <button onClick={() => onRequestDestination?.("training")}>Train</button>
        <button onClick={() => onRequestDestination?.("library")}>
          Library
        </button>
        <button onClick={() => onRequestDestination?.("statistics")}>
          Statistics
        </button>
        <button onClick={() => onRequestDestination?.("settings")}>
          Settings
        </button>
        <button onClick={() => onRequestDestination?.("history")}>
          History
        </button>
        <button onClick={onExitSettings}>Exit settings</button>
        <button onClick={() => onReturnFromHistory?.()}>
          Return from History
        </button>
        <button onClick={() => onNavigationBlockedChange?.(true)}>Block</button>
        <button onClick={() => onRequestDestination?.("statistics", { ...progress, goal: "knm" }, "replace")}>
          Confirm KNM
        </button>
        <button onClick={() => onRequestDestination?.("statistics", { view: "words", goal: "personal" })}>
          Choose personal goal
        </button>
        <button onClick={() => onRequestDestination?.("statistics", { ...progress, topic: "work" })}>
          Open work topic
        </button>
        <button onClick={() => onRequestDestination?.("statistics", { ...progress, entry: "meaning" })}>
          Open meaning
        </button>
        <button onClick={() => onRequestDestination?.("statistics", { ...progress, entry: undefined })}>
          Close meaning
        </button>
        <button onClick={() => onRequestDestination?.("statistics", { view: "words", goal: progress.goal })}>
          Close topic
        </button>
      </div>
    );
  },
}));

const { TrainingLibraryShell: ProductionTrainingLibraryShell } =
  await import("@/components/navigation/TrainingLibraryShell");

const defaultStartupSnapshot = {
  transitionId: "test-startup",
  interfaceLanguage: "en" as const,
  preferences: {
    themePreference: "system" as const,
    audioQuality: "free" as const,
    modesEnabled: ["word-to-definition" as const],
    cardFilter: "both" as const,
    languageCode: "nl",
    newReviewRatio: 2,
    activeScenario: "understanding",
    translationLang: "ru",
    preferences: { onboardingLanguage: "en" as const },
  },
};

function TrainingLibraryShell(
  props: Omit<
    React.ComponentProps<typeof ProductionTrainingLibraryShell>,
    "startupSnapshot"
  >,
) {
  return (
    <ProductionTrainingLibraryShell
      {...props}
      startupSnapshot={defaultStartupSnapshot}
    />
  );
}

const user = { id: "user-1", email: "user@test.com" } as User;

beforeEach(() => {
  trainingMounts = 0;
  window.history.replaceState({}, "", "/");
});

const wordsUrl = "/?ref=progress&destination=statistics&view=words";
const knmUrl = wordsUrl + "&goal=knm";

const searchAt = (url: string) => new URL(url, window.location.origin).search;

async function moveHistory(change: () => void) {
  await act(async () => {
    const popped = new Promise<void>(resolve => {
      window.addEventListener("popstate", () => resolve(), { once: true });
    });
    change();
    await popped;
  });
}

test.each([
  ["&topic=work&entry=meaning", "Close meaning", "&topic=work"],
  ["&topic=work", "Close topic", ""],
])("closing direct words link %s replaces its history entry", async (path, label, parent) => {
  window.history.replaceState({}, "", "/?ref=progress");
  window.history.pushState({}, "", knmUrl + path);
  render(<TrainingLibraryShell user={user} />);

  fireEvent.click(screen.getByRole("button", { name: label }));
  expect(window.location.search).toBe(searchAt(knmUrl + parent));

  await moveHistory(() => window.history.back());
  expect(window.location.search).toBe("?ref=progress");
});

test("closing a topic or meaning opened in the map returns to its parent entry", async () => {
  window.history.replaceState({}, "", knmUrl);
  render(<TrainingLibraryShell user={user} />);
  fireEvent.click(screen.getByRole("button", { name: "Open work topic" }));
  fireEvent.click(screen.getByRole("button", { name: "Open meaning" }));

  await moveHistory(() => fireEvent.click(screen.getByRole("button", { name: "Close meaning" })));
  expect(window.location.search).toBe(searchAt(knmUrl + "&topic=work"));
  await moveHistory(() => fireEvent.click(screen.getByRole("button", { name: "Close topic" })));
  expect(window.location.search).toBe(searchAt(knmUrl));
  await moveHistory(() => window.history.forward());
  expect(window.location.search).toBe(searchAt(knmUrl + "&topic=work"));
  await moveHistory(() => window.history.forward());
  expect(window.location.search).toBe(searchAt(knmUrl + "&topic=work&entry=meaning"));
});

test("a parent that has its own meaning is not the topic URL", () => {
  const topicUrl = knmUrl + "&topic=work";
  window.history.replaceState({}, "", topicUrl + "&entry=another");
  render(<TrainingLibraryShell user={user} />);
  fireEvent.click(screen.getByRole("button", { name: "Open meaning" }));
  const position = window.history.state.__2000nlAppPosition;

  fireEvent.click(screen.getByRole("button", { name: "Close meaning" }));
  expect(window.location.search).toBe(searchAt(topicUrl));
  expect(window.history.state.__2000nlAppPosition).toBe(position);
});

test("Back restores the confirmed goal when the original URL omitted it", async () => {
  window.history.replaceState({}, "", "/?ref=progress");
  window.history.pushState({}, "", wordsUrl);
  render(<TrainingLibraryShell user={user} />);

  fireEvent.click(screen.getByRole("button", { name: "Confirm KNM" }));
  expect(window.location.search).toBe(searchAt(knmUrl));
  fireEvent.click(screen.getByRole("button", { name: "Choose personal goal" }));
  expect(screen.getByText("words goal personal")).toBeInTheDocument();

  await moveHistory(() => window.history.back());
  expect(window.location.search).toBe(searchAt(knmUrl));
  expect(screen.getByText("words goal knm")).toBeInTheDocument();
  await moveHistory(() => window.history.back());
  expect(window.location.search).toBe("?ref=progress");
});

test("the billing deep link opens directly and is restored by browser navigation", () => {
  window.history.replaceState({}, "", "/?destination=billing");
  render(<TrainingLibraryShell user={user} />);
  expect(screen.getByText("destination billing")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  expect(screen.getByText("destination settings")).toBeInTheDocument();

  act(() => {
    window.history.replaceState({}, "", "/?destination=billing");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(screen.getByText("destination billing")).toBeInTheDocument();
});

test("Training and Library share one mounted Training session across history navigation", () => {
  render(<TrainingLibraryShell user={user} />);

  expect(screen.getByText("training mount 1")).toBeInTheDocument();
  expect(screen.getByText("destination training")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Library" }));

  expect(window.location.search).toBe("?destination=library");
  expect(screen.getByText("destination library")).toBeInTheDocument();
  expect(screen.getByText("training mount 1")).toBeInTheDocument();

  act(() => {
    window.history.pushState({}, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });

  expect(screen.getByText("destination training")).toBeInTheDocument();
  expect(screen.getByText("training mount 1")).toBeInTheDocument();
  expect(trainingMounts).toBe(1);
});

test("pending review blocks both deliberate and history destination changes", () => {
  render(<TrainingLibraryShell user={user} />);

  fireEvent.click(screen.getByRole("button", { name: "Block" }));
  fireEvent.click(screen.getByRole("button", { name: "Library" }));

  expect(window.location.search).toBe("");
  expect(screen.getByText("destination training")).toBeInTheDocument();

  act(() => {
    window.history.pushState({}, "", "/?destination=library");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });

  expect(window.location.search).toBe("");
  expect(screen.getByText("destination training")).toBeInTheDocument();
});

test("a blocked browser Back is reversed without overwriting the previous entry", () => {
  render(<TrainingLibraryShell user={user} />);
  fireEvent.click(screen.getByRole("button", { name: "Library" }));
  expect(screen.getByText("destination library")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Block" }));
  const go = vi.spyOn(window.history, "go").mockImplementation(() => undefined);

  act(() => {
    window.history.replaceState(
      { __2000nlAppPosition: 0, original: "keep-me" },
      "",
      "/",
    );
    window.dispatchEvent(
      new PopStateEvent("popstate", {
        state: { __2000nlAppPosition: 0, original: "keep-me" },
      }),
    );
  });

  expect(go).toHaveBeenCalledWith(1);
  expect(window.history.state.original).toBe("keep-me");
  expect(screen.getByText("destination library")).toBeInTheDocument();
  go.mockRestore();
});

test("a blocked unknown entry cannot change the URL while keeping the same parsed destination", () => {
  render(<TrainingLibraryShell user={user} />);
  fireEvent.click(screen.getByRole("button", { name: "Block" }));

  act(() => {
    window.history.replaceState(
      { external: "keep-me" },
      "",
      "/outside?source=external",
    );
    window.dispatchEvent(
      new PopStateEvent("popstate", { state: { external: "keep-me" } }),
    );
  });

  expect(window.location.pathname).toBe("/");
  expect(window.location.search).toBe("");
  expect(screen.getByText("destination training")).toBeInTheDocument();
});

test("all destinations share the mounted Training session and browser history", () => {
  render(<TrainingLibraryShell user={user} />);

  fireEvent.click(screen.getByRole("button", { name: "Statistics" }));
  expect(window.location.search).toBe("?destination=statistics");
  expect(screen.getByText("destination statistics")).toBeInTheDocument();
  expect(screen.getByText("training mount 1")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  expect(window.location.search).toBe("?destination=settings");
  expect(screen.getByText("destination settings")).toBeInTheDocument();

  act(() => {
    window.history.pushState({}, "", "/?destination=statistics");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(screen.getByText("destination statistics")).toBeInTheDocument();
  expect(trainingMounts).toBe(1);
});

test("a direct Statistics URL survives shell hydration", () => {
  window.history.replaceState({}, "", "/?destination=statistics");

  render(<TrainingLibraryShell user={user} />);

  expect(screen.getByText("destination statistics")).toBeInTheDocument();
  expect(window.location.search).toBe("?destination=statistics");
});

test("Training history is a secondary destination in the common shell", () => {
  render(<TrainingLibraryShell user={user} />);

  fireEvent.click(screen.getByRole("button", { name: "History" }));

  expect(window.location.search).toBe("?destination=history");
  expect(screen.getByText("destination history")).toBeInTheDocument();
  expect(screen.getByText("training mount 1")).toBeInTheDocument();

  act(() => {
    window.history.pushState({}, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });

  expect(screen.getByText("destination training")).toBeInTheDocument();
  expect(trainingMounts).toBe(1);
});

test("a direct Training history URL survives shell hydration", () => {
  window.history.replaceState({}, "", "/?destination=history");

  render(<TrainingLibraryShell user={user} />);

  expect(screen.getByText("destination history")).toBeInTheDocument();
  expect(window.location.search).toBe("?destination=history");
});

test("returning from History consumes its entry so Back reaches the preceding document", async () => {
  window.history.replaceState(
    { origin: "before-training" },
    "",
    "/?origin=before",
  );
  window.history.pushState({}, "", "/");
  render(<TrainingLibraryShell user={user} />);

  fireEvent.click(screen.getByRole("button", { name: "History" }));
  expect(window.location.search).toBe("?destination=history");

  await moveHistory(() => fireEvent.click(screen.getByRole("button", { name: "Return from History" })));
  expect(window.location.search).toBe("");
  expect(screen.getByText("destination training")).toBeInTheDocument();

  await act(async () => {
    await new Promise<void>((resolve) => {
      window.addEventListener("popstate", () => resolve(), { once: true });
      window.history.back();
    });
  });
  expect(window.location.search).toBe("?origin=before");
});


test("approved history returns to its Statistics origin without remounting Training", async () => {
  try {
    window.history.replaceState({},"","/");
    render(<TrainingLibraryShell user={{id:"user-1"} as User} />);
    fireEvent.click(screen.getByRole("button",{name:"Statistics"}));
    fireEvent.click(screen.getByRole("button",{name:"History"}));
    expect(screen.getByText("destination history")).toBeInTheDocument();
    await moveHistory(() => fireEvent.click(screen.getByRole("button",{name:"Return from History"})));
    expect(screen.getByText("destination statistics")).toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get("destination")).toBe("statistics");
    expect(trainingMounts).toBe(1);
  } finally { vi.unstubAllEnvs(); }
});

test('an invitation enters the existing library shell without a secret URL parameter',()=>{
 render(<TrainingLibraryShell user={user} invitationCode={'A'.repeat(26)}/>);
 expect(screen.getByText('destination library')).toBeInTheDocument();expect(window.location.href).not.toContain('A'.repeat(26));
});

test("a successful launch leaves Library even if the URL was already restored", () => {
  render(<TrainingLibraryShell user={user} />);
  fireEvent.click(screen.getByRole("button", { name: "Library" }));
  expect(screen.getByText("destination library")).toBeVisible();
  window.history.replaceState(window.history.state, "", "/");
  const entries = window.history.length;
  fireEvent.click(screen.getByRole("button", { name: "Train" }));
  expect(screen.getByText("destination training")).toBeVisible();
  expect(window.history.length).toBe(entries);
  expect(trainingMounts).toBe(1);
});

test("settings exit returns to its actual origin without duplicating it", async () => {
  render(<TrainingLibraryShell user={user}/>);
  fireEvent.click(screen.getByText("Library"));
  fireEvent.click(screen.getByText("Settings"));
  await moveHistory(() => fireEvent.click(screen.getByText("Exit settings")));
  expect(screen.getByText("destination library")).toBeVisible();
  await moveHistory(() => history.back());
  expect(screen.getByText("destination training")).toBeVisible();
});

test("exit from direct settings link stays inside the app", () => {
  history.replaceState({}, "", "/?destination=settings");
  render(<TrainingLibraryShell user={user}/>);
  fireEvent.click(screen.getByText("Exit settings"));
  expect(screen.getByText("destination training")).toBeVisible();
});
