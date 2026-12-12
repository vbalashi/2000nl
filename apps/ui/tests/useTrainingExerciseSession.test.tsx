import {act,renderHook,waitFor} from "@testing-library/react";
import {afterEach,expect,test,vi} from "vitest";
import {useTrainingExerciseSession,type ExerciseLookahead,type ExerciseNext,type ExercisePreparation} from "@/components/training/useTrainingExerciseSession";
import {PlatformTrainingActionError} from "@/lib/platform/platformV2TrainingActionClient";
import {readPendingTrainingGrade,startTrainingGradeDelivery} from "@/lib/training/trainingGradeOutbox";

const submitIdiom = vi.hoisted(() => vi.fn());
vi.mock("@/lib/platform/platformV2IdiomExerciseClient", () => ({ submitIdiomExerciseAction: submitIdiom }));
type C={targetId:string;targetKey:string;entryId:string};type Content={text:string};
type RuntimeProps={id:string;language:string;serverCount?:number;members?:Array<{targetId:string;consumedAt:string|null;unavailableAt:string|null}>};
const candidate={status:"ready" as const,ordinal:1,targetId:"one",targetKey:"one",entryId:"entry-one"};
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(yes=>{resolve=yes;});return {promise,resolve};}
function setup(lookahead?: ExerciseLookahead<C, Content>){
 const next=vi.fn<() => Promise<ExerciseNext<C>>>().mockResolvedValue(candidate);
 const prepare=vi.fn<(candidate: C, signal: AbortSignal, force: boolean) => Promise<ExercisePreparation<Content>>>().mockResolvedValue({state:"ready",content:{text:"example"}});
 const mark=vi.fn().mockResolvedValue({}),actClient=vi.fn().mockResolvedValue({}),progress=vi.fn(),replaced=vi.fn();
 const adapter={next,capturePreparation:()=>prepare,markUnavailable:mark,act:actClient,timing:{selection:"next-card.selection" as const,preparation:"next-card.lookup" as const}};
 const hook=renderHook(({id,language,serverCount=0,members}:RuntimeProps)=>useTrainingExerciseSession({identity:id,preparationIdentity:language,
  session:{sessionId:id,completedActions:serverCount,plannedTotal:5,members},adapter,lookahead,onProgress:progress,onSuperseded:replaced}),{initialProps:{id:"run",language:"nl"} as RuntimeProps});
 return {...hook,next,prepare,mark,actClient,progress,replaced};
}
afterEach(() => {
  localStorage.clear();
  submitIdiom.mockReset();
  vi.unstubAllGlobals();
});
test("accepted grading with unavailable next content retries only preparation",async()=>{
 const hook=setup();await waitFor(()=>expect(hook.result.current.candidate).not.toBeNull());
 hook.next.mockRejectedValueOnce(new Error("offline"));
 await act(async()=>{await hook.result.current.grade("success");});expect(hook.result.current.failed).toBe(true);expect(hook.progress).toHaveBeenCalledOnce();
 await act(async()=>{await hook.result.current.retry();});expect(hook.actClient).toHaveBeenCalledOnce();expect(hook.progress).toHaveBeenCalledOnce();expect(hook.result.current.candidate).not.toBeNull();
});
test("uncertain grading freezes payload and event ID until explicit Retry",async()=>{
 const hook=setup();hook.actClient.mockRejectedValueOnce(new Error("offline"));await waitFor(()=>expect(hook.result.current.candidate).not.toBeNull());
 await act(async()=>{await hook.result.current.grade("success");});expect(hook.result.current.actionRetryRequired).toBe(true);
 await act(async()=>{await hook.result.current.grade("fail");});expect(hook.actClient).toHaveBeenCalledOnce();expect(hook.progress).not.toHaveBeenCalled();
 await act(async()=>{await hook.result.current.retry();});expect(hook.actClient).toHaveBeenCalledTimes(2);expect(hook.actClient.mock.calls[1]).toEqual(hook.actClient.mock.calls[0]);expect(hook.progress).toHaveBeenCalledOnce();
});
test("late unavailable marks cannot continue a replaced run",async()=>{
 const hook=setup();await waitFor(()=>expect(hook.result.current.candidate).not.toBeNull());
 const marked=deferred<unknown>();hook.mark.mockReturnValueOnce(marked.promise);hook.next.mockResolvedValueOnce({status:"unavailable",targetId:"old",reason:"projection-missing"});
 let old!:Promise<void>;act(()=>{old=hook.result.current.loadNext();});await waitFor(()=>expect(hook.mark).toHaveBeenCalledOnce());
 hook.rerender({id:"replacement",language:"nl"});await waitFor(()=>expect(hook.next).toHaveBeenCalledTimes(3));
 await act(async()=>{marked.resolve({});await old;});expect(hook.next).toHaveBeenCalledTimes(3);expect(hook.result.current.candidate?.targetId).toBe("one");
});
test("a preparation preference refresh cannot discard an accepted grading receipt",async()=>{
 const hook=setup();await waitFor(()=>expect(hook.result.current.candidate).not.toBeNull());const receipt=deferred<unknown>();hook.actClient.mockReturnValueOnce(receipt.promise);
 let grade!:Promise<void>;act(()=>{grade=hook.result.current.grade("success");});hook.rerender({id:"run",language:"ru"});expect(hook.next).toHaveBeenCalledOnce();
 await act(async()=>{receipt.resolve({});await grade;});expect(hook.progress).toHaveBeenCalledOnce();expect(hook.result.current.completed).toBe(1);expect(hook.next).toHaveBeenCalledTimes(2);
});
test("a predecessor grade completing after unmount cannot advance progress or load",async()=>{
 const hook=setup();await waitFor(()=>expect(hook.result.current.candidate).not.toBeNull());const receipt=deferred<unknown>();hook.actClient.mockReturnValueOnce(receipt.promise);
 let grade!:Promise<void>;act(()=>{grade=hook.result.current.grade("success");});hook.unmount();await act(async()=>{receipt.resolve({});await grade;});expect(hook.progress).not.toHaveBeenCalled();expect(hook.next).toHaveBeenCalledOnce();
});
test("superseded next retires the run once, including subsequent retries",async()=>{
 const hook=setup();await waitFor(()=>expect(hook.result.current.candidate).not.toBeNull());hook.next.mockResolvedValue({status:"superseded"});
 await act(async()=>{await hook.result.current.loadNext();await hook.result.current.retry();});expect(hook.replaced).toHaveBeenCalledOnce();expect(hook.result.current.superseded).toBe(true);expect(hook.result.current.candidate).toBeNull();
});
test("superseded action retires without accepting a rejected grade",async()=>{
 const hook=setup();hook.actClient.mockRejectedValue(new Error("training_session_superseded"));await waitFor(()=>expect(hook.result.current.candidate).not.toBeNull());
 await act(async()=>{await hook.result.current.grade("success");});expect(hook.replaced).toHaveBeenCalledOnce();expect(hook.progress).not.toHaveBeenCalled();expect(hook.next).toHaveBeenCalledOnce();
});
test("authoritative terminal count wins over the local presentation count",async()=>{
 const hook=setup();await waitFor(()=>expect(hook.result.current.candidate).not.toBeNull());hook.next.mockResolvedValue({status:"exhausted",completedActions:3});
 await act(async()=>{await hook.result.current.loadNext();});expect(hook.result.current.completed).toBe(3);expect(hook.result.current.terminal).toBe("complete");expect(hook.actClient).not.toHaveBeenCalled();
});
test("pending translation retains one trailing hint without aborting the active read",async()=>{
 const hook=setup();await waitFor(()=>expect(hook.result.current.candidate).not.toBeNull());
 const pending=deferred<ExercisePreparation<Content>>();hook.prepare.mockReturnValueOnce(pending.promise);let read!:Promise<void>;
 act(()=>{read=hook.result.current.loadNext(false,true);});await waitFor(()=>expect(hook.prepare).toHaveBeenCalledTimes(2));
 await act(async()=>{await hook.result.current.loadNext(false,true);await hook.result.current.loadNext(false,true);});expect(hook.next).toHaveBeenCalledTimes(2);
 await act(async()=>{pending.resolve({state:"translation-pending"});await read;});await waitFor(()=>expect(hook.next).toHaveBeenCalledTimes(3));expect(hook.actClient).not.toHaveBeenCalled();expect(hook.mark).not.toHaveBeenCalled();
});

test.each(["one","external","partial"] as const)("a deferred grade reconciles %s snapshot progress without replay",async(consumed)=>{
 const hook=setup();await waitFor(()=>expect(hook.result.current.candidate).not.toBeNull());
 const receipt=deferred<unknown>();hook.actClient.mockReturnValueOnce(receipt.promise);
 let grade!:Promise<void>;act(()=>{grade=hook.result.current.grade("success");});
 const members=consumed==="partial"?undefined:["one","external","remaining"].map(targetId=>({targetId,consumedAt:targetId===consumed?"2026-10-31T18:00:00Z":null,unavailableAt:null}));
 hook.rerender({id:"run",language:"nl",serverCount:1,members});
 hook.next.mockResolvedValue({...candidate,targetId:"remaining",targetKey:"remaining",entryId:"entry-remaining"});
 await act(async()=>{receipt.resolve({});await grade;});
 const expected=consumed==="external"?2:1;
 expect(hook.result.current.completed).toBe(expected);expect(hook.progress).toHaveBeenLastCalledWith({sessionId:"run",completedActions:expected,completionReason:null});expect(hook.actClient).toHaveBeenCalledOnce();
});

test("a second grade while the first receipt is pending is not submitted",async()=>{
 const hook=setup();await waitFor(()=>expect(hook.result.current.candidate).not.toBeNull());
 const receipt=deferred<unknown>();hook.actClient.mockReturnValueOnce(receipt.promise);
 let first!:Promise<void>,second!:Promise<void>;act(()=>{first=hook.result.current.grade("success");second=hook.result.current.grade("fail");});
 expect(hook.actClient).toHaveBeenCalledOnce();await act(async()=>{receipt.resolve({});await Promise.all([first,second]);});expect(hook.actClient).toHaveBeenCalledOnce();expect(hook.progress).toHaveBeenCalledOnce();
});

test.each(["language change", "Known first", "exit and reconnect"] as const)(
  "reconciles an early grade through %s", async scenario => {
    const held = new Set<string>();
    vi.stubGlobal("navigator", {
      locks: { request: async (key: string, ...args: unknown[]) => {
        const run = args.at(-1) as (lock: object | null) => unknown;
        if (held.has(key)) return run(null);
        held.add(key);
        try { return await run({}); } finally { held.delete(key); }
      } },
    });
    const successor = { ...candidate, targetId: "two", targetKey: "two", entryId: "entry-two", ordinal: 2 };
    const outcome = deferred<void | Error>();
    submitIdiom.mockImplementationOnce(async () => {
      const error = await outcome.promise;
      if (error) throw error;
    });
    const hook = setup({
      userId: "learner",
      lane: "idiom",
      prepare: async () => ({
        candidate: successor,
        content: { text: "reserved successor" },
        permit: { permitId: "permit", runGeneration: 1, expiresAt: new Date(Date.now() + 60_000).toISOString() },
      }),
      createGrade: (card, reviewResult, clientEventId) => ({
        actionId: "review-exercise", reviewResult, clientEventId, trainingSessionId: "run",
        target: { kind: "training-exercise", family: "idiom", direction: "direct", targetId: card.targetId, stateRevision: "untracked" },
      }),
    });
    await waitFor(() => expect(hook.result.current.candidate?.targetId).toBe("one"));
    await act(async () => { hook.result.current.prepareSuccessor(); });
    await act(async () => { await hook.result.current.grade("success"); });
    expect(hook.result.current.candidate?.targetId).toBe("two");
    expect(hook.result.current.reservation?.waitingForPreviousGrade).toBe(true);

    if (scenario === "exit and reconnect") {
      const onRejected = vi.fn();
      const stopDelivery = startTrainingGradeDelivery("learner", onRejected);
      try {
        await act(async () => { outcome.resolve(new TypeError("disconnected")); });
        const pending = readPendingTrainingGrade("learner", "idiom");
        expect(pending).not.toBeNull();
        hook.unmount();
        submitIdiom.mockResolvedValueOnce({});
        window.dispatchEvent(new Event("online"));
        await waitFor(() => expect(readPendingTrainingGrade("learner", "idiom")).toBeNull());
        expect(submitIdiom.mock.calls).toEqual([[pending?.request, "learner"], [pending?.request, "learner"]]);
        expect(hook.progress).not.toHaveBeenCalled();
        expect(onRejected).not.toHaveBeenCalled();
      } finally {
        stopDelivery();
      }
      return;
    }

    const knownFirst = scenario === "Known first";
    if (scenario === "language change") {
      hook.rerender({ id: "run", language: "ru" });
      await waitFor(() => expect(hook.result.current.candidate?.targetId).toBe("one"));
    }
    hook.next.mockResolvedValue(successor);
    await act(async () => {
      outcome.resolve(knownFirst ? new PlatformTrainingActionError("training_exercise_not_available", 409) : undefined);
    });
    expect(hook.result.current.candidate?.targetId).toBe("two");
    expect(hook.result.current.content?.text).toBe("example");
    expect(hook.result.current.completed).toBe(knownFirst ? 0 : 1);
    expect(hook.result.current.reservation).toBeUndefined();
    expect(readPendingTrainingGrade("learner", "idiom")).toBeNull();
    expect(submitIdiom).toHaveBeenCalledOnce();
    expect(hook.actClient).not.toHaveBeenCalled();
  },
);
