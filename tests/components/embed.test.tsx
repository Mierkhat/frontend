// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ExitController, MierkhatError, inspectSigned, bundleSchema } from "@mierkhat/sdk";
import { MierkhatReview, type MierkhatReviewProps } from "../../embed/src/index.js";
import deployments from "../../src/deployments.json";
import historical from "../fixtures/chain-success.json";
import { t } from "@mierkhat/copy";
// These test callback orchestration; real SDK policy/XDR is covered by SDK tests.
vi.mock("@mierkhat/sdk", async importOriginal => {
  const real = await importOriginal<typeof import("@mierkhat/sdk")>();
  return { ...real, verifyReview: vi.fn(candidate => candidate) };
});
const bundle = bundleSchema.parse({...deployments[0],enabled:true,reviewed:true});
const attempt = inspectSigned(historical.envelopeXdr, bundle);
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); localStorage.clear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });
function properties(): MierkhatReviewProps {
  return { deployment:bundle, draft:attempt.review.draft,
    wallet:{identity:async()=>({address:attempt.review.draft.intent.owner,networkPassphrase:bundle.networkPassphrase}),sign:vi.fn()},
    prepare:vi.fn(async()=>attempt.review), ledger:async()=>({sequence:attempt.review.preparedLedger,timestamp:attempt.review.preparedTime,sourceSequence:"1"}),
    verifyDeployment:async()=>{},submit:vi.fn(async()=>{}),
    lookup:vi.fn(async (hash: string)=>({hash,state:"unknown" as const,observedAt:new Date().toISOString()})),onReceipt:vi.fn(),onStatus:vi.fn() };
}
function button(name: string) { return Array.from(host.querySelectorAll("button")).find(b=>b.textContent===name)!; }
async function prepared(p: MierkhatReviewProps) {
  await act(()=>root.render(createElement(MierkhatReview,p)));
  await act(async()=>button(t("review.refresh")).click());
  expect(button(t("action.sign")).disabled).toBe(true);
  await act(()=>host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
}
it("retains the exact attempt after a lost response and blocks replacement signing across draft changes",async()=>{
  const p=properties(), sign=vi.spyOn(ExitController.prototype,"signExit").mockResolvedValue(attempt);
  vi.mocked(p.submit).mockRejectedValueOnce(Error("lost response")).mockResolvedValueOnce({});
  await prepared(p);
  await act(async()=>button(t("action.sign")).click());
  expect(button(t("embed.retry"))).toBeDefined();
  await act(()=>root.render(createElement(MierkhatReview,{...p,draft:{...p.draft,revision:p.draft.revision+1,intent:{...p.draft.intent,shares:"1"}}})));
  expect(button(t("review.refresh")).disabled).toBe(true);
  await act(async()=>button(t("embed.retry")).click());
  expect(sign).toHaveBeenCalledTimes(1);
  expect(p.submit).toHaveBeenCalledTimes(2);
  expect(vi.mocked(p.submit).mock.calls[0]![0]).toBe(vi.mocked(p.submit).mock.calls[1]![0]);
  expect(vi.mocked(p.submit).mock.calls[1]![0].signedXdr).toBe(attempt.signedXdr);
  expect(vi.mocked(p.submit).mock.calls[1]![0].txHash).toBe(attempt.txHash);
  expect(vi.mocked(p.submit).mock.calls[1]![0].signedEnvelopeDigest).toBe(attempt.signedEnvelopeDigest);
  expect(host.textContent).toContain("100"); // frozen signed shares, not the parent's new amount
});
it("refreshes a stale review and requires confirmation again",async()=>{
  const p=properties();vi.spyOn(ExitController.prototype,"signExit").mockRejectedValueOnce(new MierkhatError("StaleQuote","review.stale"));
  await prepared(p);
  await act(async()=>button(t("action.sign")).click());
  expect(host.textContent).toContain(t("review.stale"));
  await act(async()=>button(t("review.refresh")).click());
  expect(p.prepare).toHaveBeenCalledTimes(2);
  expect(button(t("action.sign")).disabled).toBe(true);
  expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
});
it("keeps a terminal receipt when the original submit callback later rejects",async()=>{
  const p=properties(); let reject!: (e: unknown)=>void;
  vi.spyOn(ExitController.prototype,"signExit").mockResolvedValue(attempt);
  vi.mocked(p.submit).mockImplementation(()=>new Promise((_,r)=>{reject=r;}));
  vi.mocked(p.lookup).mockResolvedValue({hash:attempt.txHash,state:"succeeded",observedAt:new Date().toISOString()});
  await prepared(p);
  await act(async()=>button(t("action.sign")).click());
  await act(async()=>{reject(Error("late rejection"));});
  expect(p.onReceipt).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain(t("success.heading"));
  expect(button(t("embed.retry"))).toBeUndefined();
});
<<<<<<< HEAD
=======
it("shows a neutral configuration message when the deployment profile is untrusted",async()=>{
  const p=properties(), sign=vi.spyOn(ExitController.prototype,"signExit");
  const untrusted={...bundle,profileHash:bundle.profileHash.slice(0,-1)+(bundle.profileHash.endsWith("0")?"1":"0")};
  await act(()=>root.render(createElement(MierkhatReview,{...p,deployment:untrusted})));
  expect(host.textContent).toContain(t("embed.unsupported_deployment_heading"));
  expect(host.querySelector('[role="alert"]')!.textContent).toBe(t("embed.unsupported_deployment"));
  expect(host.querySelector("button")).toBeNull();
  expect(host.querySelector('input[type="checkbox"]')).toBeNull();
  expect(p.onStatus).toHaveBeenCalledWith("unavailable");
  expect(p.prepare).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
});
it("lets the host set the recovery heading without changing status or verified amounts",async()=>{
  const p=properties();
  vi.spyOn(ExitController.prototype,"signExit").mockResolvedValue(attempt);
  vi.spyOn(localStorage,"setItem").mockImplementation(()=>{throw Error("blocked");});
  const expected=formatAmount(attempt.review.expectedReceiveRaw, settlement.decimals);
  await prepared(p,{recoveryHeading:"Keep my receipt"});
  const statusBefore=host.querySelector('[role="status"]')!.textContent;
  expect(host.textContent).toContain(expected);
  await act(async()=>button(t("action.sign")).click());
  expect(host.querySelector("h3")!.textContent).toBe("Keep my receipt");
  expect(host.querySelector('[role="status"]')!.textContent).toBe(statusBefore);
  expect(vi.mocked(p.onStatus).mock.calls.at(-1)?.[0]).toBe("review");
  expect(host.textContent).toContain(expected);
  expect(p.submit).not.toHaveBeenCalled();
});
it("does not submit or expose a signed payload when wallet cancellation follows an expired unsigned review",async()=>{
  const p=properties();
  vi.setSystemTime(new Date("2026-12-19T12:00:00Z"));
  vi.spyOn(ExitController.prototype,"signExit").mockRejectedValueOnce(new MierkhatError("WalletCancelled","wallet.cancelled"));
  await prepared(p);
  await act(async()=>button(t("action.sign")).click());
  expect(p.submit).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain(attempt.signedXdr);
  expect(host.textContent).not.toContain(attempt.txHash);
  vi.useRealTimers();
});

it("gives two embeds on the same page distinct accessible identifiers",async()=>{
  const secondHost=document.createElement("div"); document.body.append(secondHost);
  const secondRoot=createRoot(secondHost);
  try {
    const p1=properties(), p2=properties();
    await act(()=>root.render(createElement(MierkhatReview,p1)));
    await act(()=>secondRoot.render(createElement(MierkhatReview,p2)));
    await act(async()=>buttonIn(host,t("review.refresh")).click());
    await act(async()=>buttonIn(secondHost,t("review.refresh")).click());
    const heading1=host.querySelector("h2")!, heading2=secondHost.querySelector("h2")!;
    const section1=host.querySelector("section")!, section2=secondHost.querySelector("section")!;
    expect(heading1.id).not.toBe(heading2.id);
    expect(section1.getAttribute("aria-labelledby")).toBe(heading1.id);
    expect(section2.getAttribute("aria-labelledby")).toBe(heading2.id);
    const input1=host.querySelector<HTMLInputElement>('input[type="checkbox"]')!, input2=secondHost.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const label1=host.querySelector("label")!, label2=secondHost.querySelector("label")!;
    expect(input1.id).not.toBe(input2.id);
    expect(label1.htmlFor).toBe(input1.id);
    expect(label2.htmlFor).toBe(input2.id);
    const status1=host.querySelector('[role="status"]')!, status2=secondHost.querySelector('[role="status"]')!;
    expect(status1.id).not.toBe(status2.id);
    vi.mocked(p1.prepare).mockRejectedValueOnce(new MierkhatError("StaleQuote","review.stale"));
    await act(async()=>buttonIn(host,t("review.refresh")).click());
    expect(host.querySelector('[role="alert"]')!.textContent).toBe(t("review.stale"));
    expect(secondHost.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector('[role="status"]')!.textContent).toBe(t("service.unavailable"));
    expect(secondHost.querySelector('[role="status"]')!.textContent).toBe("");
  } finally { await act(()=>secondRoot.unmount()); secondHost.remove(); }
});
it("keeps the public hash and signed attempt when recovery storage is blocked",async()=>{
  const p=properties(), sign=vi.spyOn(ExitController.prototype,"signExit").mockResolvedValue(attempt);
  vi.spyOn(localStorage,"setItem").mockImplementation(()=>{throw Error("blocked");});
  await prepared(p);
  await act(async()=>button(t("action.sign")).click());
  expect(p.submit).not.toHaveBeenCalled();
  expect(host.textContent).toContain(attempt.txHash);
  expect(host.querySelector("h3")!.textContent).toBe(t("embed.recovery_heading"));
  expect(host.textContent).toContain(t("app.storage_before_send"));
  expect(host.textContent).not.toContain(attempt.signedXdr);
  await act(async()=>button(t("app.storage_continue")).click());
  expect(sign).toHaveBeenCalledTimes(1);
  expect(p.submit).toHaveBeenCalledTimes(1);
  expect(vi.mocked(p.submit).mock.calls[0]![0]).toBe(attempt);
  for(let n=0;n<localStorage.length;n++){const key=localStorage.key(n)!;expect(localStorage.getItem(key)).not.toContain(attempt.signedXdr);}
});
it("reports read-only prepare, review, signing and pending lifecycle stages without exposing XDR",async()=>{
  const p=properties();
  const events: ReviewLifecycleEvent[]=[];
  let resolvePrepare!: (r: typeof attempt.review)=>void;
  let resolveSign!: (a: typeof attempt)=>void;
  vi.mocked(p.prepare).mockImplementationOnce(()=>new Promise(resolve=>{resolvePrepare=resolve;}));
  vi.spyOn(ExitController.prototype,"signExit").mockImplementationOnce(()=>new Promise(resolve=>{resolveSign=resolve;}));
  await act(()=>root.render(createElement(MierkhatReview,{...p,onLifecycleChange:(event)=>events.push(event)})));
  expect(events).toEqual([]);
  await act(async()=>{button(t("review.refresh")).click();});
  expect(events).toEqual([{stage:"prepare",intentHash:attempt.review.intentHash}]);
  expect(Object.isFrozen(events[0])).toBe(true);
  await act(async()=>{resolvePrepare(attempt.review);});
  expect(events.map(e=>e.stage)).toEqual(["prepare","review"]);
  expect(events[1]).toEqual({stage:"review",intentHash:attempt.review.intentHash});
  expect(Object.isFrozen(events[1])).toBe(true);
  await act(()=>host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  await act(async()=>{button(t("action.sign")).click();});
  expect(events.map(e=>e.stage)).toEqual(["prepare","review","signing"]);
  expect(events[2]).toEqual({stage:"signing",intentHash:attempt.review.intentHash});
  await act(async()=>{resolveSign(attempt);});
  expect(events.map(e=>e.stage)).toEqual(["prepare","review","signing","pending"]);
  expect(events[3]).toEqual({stage:"pending",intentHash:attempt.review.intentHash,txHash:attempt.txHash});
  expect(Object.isFrozen(events[3])).toBe(true);
  for(const event of events){
    const serialized=JSON.stringify(event);
    expect(serialized).not.toContain(attempt.signedXdr);
    expect(serialized).not.toContain(historical.envelopeXdr);
    expect(serialized).not.toContain("signedXdr");
    expect(serialized).not.toContain("envelopeXdr");
  }
  for(let n=0;n<localStorage.length;n++){const key=localStorage.key(n)!;expect(localStorage.getItem(key)).not.toContain(attempt.signedXdr);}
});
it("does not emit lifecycle stages when the deployment profile is untrusted",async()=>{
  const p=properties(), onLifecycleChange=vi.fn();
  const untrusted={...bundle,profileHash:bundle.profileHash.slice(0,-1)+(bundle.profileHash.endsWith("0")?"1":"0")};
  await act(()=>root.render(createElement(MierkhatReview,{...p,deployment:untrusted,onLifecycleChange})));
  expect(onLifecycleChange).not.toHaveBeenCalled();
  expect(p.onStatus).toHaveBeenCalledWith("unavailable");
});
>>>>>>> 1b84358 (test: cover wallet cancellation after review expiry)
