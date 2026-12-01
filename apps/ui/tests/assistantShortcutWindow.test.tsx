import React from "react";
import {render, screen, within} from "@testing-library/react";
import {expect, it, vi} from "vitest";
import {AssistantShortcutContext, useAssistantShortcut} from "@/components/navigation/AssistantShortcutContext";

it("reopens a shortcut inside the same pane until the underlying sense changes", () => {
  const host = document.createElement("section");
  document.body.appendChild(host);
  const dismiss = vi.fn();
  const resume = vi.fn();
  const detach = vi.fn();
  const attach = vi.fn((_owner:string, _opener:HTMLElement | null, _dismiss:() => void, _resume:(opener:HTMLButtonElement) => boolean) => detach);
  function Shortcut({active,scope}:{active:boolean;scope:string}) {
    const opener = React.useRef<HTMLButtonElement>(null);
    const pane = useAssistantShortcut(active,scope,opener,dismiss,resume);
    return <><button ref={opener}>Ask about the card</button>{pane.render(<button>Card conversation</button>)}</>;
  }
  function app(active:boolean,scope:string,owner:string | null) {
    return <AssistantShortcutContext.Provider value={{host,owner,attach,showGeneral:vi.fn(),close:vi.fn()}}>
      <Shortcut active={active} scope={scope}/>
    </AssistantShortcutContext.Provider>;
  }
  try {
    const view = render(app(true,"sense-2",null));
    const [owner,button,dismissShortcut,resumeShortcut] = attach.mock.calls[0];
    expect(button).toBe(screen.getByText("Ask about the card"));
    view.rerender(app(true,"sense-2",owner));
    expect(within(host).getByRole("button",{name:"Card conversation"})).toBeVisible();
    dismissShortcut();
    view.rerender(app(false,"sense-2",null));
    expect(dismiss).toHaveBeenCalledOnce();
    expect(detach).toHaveBeenCalledOnce();
    expect(host).toBeEmptyDOMElement();
    expect(resumeShortcut(button as HTMLButtonElement)).toBe(true);
    expect(resume).toHaveBeenCalledOnce();
    view.rerender(app(false,"sense-1",null));
    expect(resumeShortcut(button as HTMLButtonElement)).toBe(false);
    expect(resume).toHaveBeenCalledOnce();
  } finally { host.remove(); }
});
