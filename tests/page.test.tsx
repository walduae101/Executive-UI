// @vitest-environment jsdom
import { experimental_scanPublicSdkOnly } from "@cloudroom-dev/plugin-sdk/testing";
import { loadPluginApp, renderSlot } from "@cloudroom-dev/plugin-sdk/testing/app";
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import bundle from "../executive-ui.json";
import type { Status } from "../src/setup";
import { WORDS } from "../src/words";

const app = await loadPluginApp(() => import("../app"));
const none: Status = {
  phase: "idle",
  plugins: bundle.plugins.map(({ id }) => ({ id, on: false })),
  skills: { have: 0, all: 24 },
  look: false,
  canGoBack: false,
  problem: null,
};
const whole: Status = {
  ...none,
  plugins: none.plugins.map(({ id }) => ({ id, on: true })),
  skills: { have: 24, all: 24 },
  look: true,
  canGoBack: true,
};
const open = (status: () => Status, more: Partial<Record<"apply" | "stop" | "goBack", () => Status>> = {}) =>
  renderSlot(app.navPanels[0]!, { subPath: "" }, { rpc: { status, ...more } as never });

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  kept.set("executive-ui:language", "en");
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test("one press asks, and the page follows until everything is there", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let now: Status = none;
  const slot = open(() => now, { apply: () => (now = { ...none, phase: "load" }) });
  fireEvent.click(await slot.findByRole("button", { name: WORDS.en.apply }));
  await slot.findByText(WORDS.en.loadTitle);
  now = { ...none, phase: "ask" };
  await vi.advanceTimersByTimeAsync(3100);
  await slot.findByText(WORDS.en.ask);

  now = { ...none, phase: "work", plugins: none.plugins.map((p, i) => ({ ...p, on: i < 9 })), skills: { have: 3, all: 24 } };
  await vi.advanceTimersByTimeAsync(3100);
  await slot.findByText("9 of 15 plugins");
  await slot.findByText("3 of 24 skills");
  expect(slot.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("12");

  now = whole;
  await vi.advanceTimersByTimeAsync(3100);
  await slot.findByText(WORDS.en.doneTitle);
  expect(slot.getAllByText(/In place/)).toHaveLength(15);
});

test("going back needs a second press and says what happens", async () => {
  const goBack = vi.fn(() => none);
  const slot = open(() => whole, { goBack });
  fireEvent.click(await slot.findByRole("button", { name: WORDS.en.back }));
  await slot.findByText(WORDS.en.backText[0]);
  expect(goBack).not.toHaveBeenCalled();
  fireEvent.click(slot.getByRole("button", { name: WORDS.en.cancel }));
  fireEvent.click(await slot.findByRole("button", { name: WORDS.en.back }));
  fireEvent.click(await slot.findByRole("button", { name: WORDS.en.backYes }));
  await slot.findByText(WORDS.en.returned);
  slot.getByRole("button", { name: WORDS.en.reload });
  expect(goBack).toHaveBeenCalledTimes(1);
});

test("each problem is said in words with the right way on", async () => {
  const some = { ...whole, look: false, plugins: whole.plugins.map((p, i) => ({ ...p, on: i > 1 })), skills: { have: 20, all: 24 } };
  const stopped = open(() => ({ ...some, problem: "stopped" }));
  await stopped.findByText(WORDS.en.problems.stopped);
  stopped.getByText("13 of 15 plugins");
  stopped.getByText("20 of 24 skills");
  stopped.getByText("Executive Center, Chat Personas");
  stopped.getByRole("button", { name: WORDS.en.again });
  stopped.getByRole("button", { name: WORDS.en.back });
  cleanup();

  const goBack = vi.fn(() => none);
  const failed = open(() => ({ ...some, problem: "back-failed" }), { goBack });
  await failed.findByText(WORDS.en.problems["back-failed"]);
  failed.getByRole("button", { name: WORDS.en.apply });
  fireEvent.click(failed.getByRole("button", { name: WORDS.en.backYes }));
  await failed.findByText(WORDS.en.returned);
  cleanup();

  const old = open(() => ({ ...none, problem: "too-old" }));
  await old.findByText(WORDS.en.problems["too-old"]);
  old.getByRole("button", { name: WORDS.en.again });
});

test("waiting can be stopped, and the keyboard goes on from the card", async () => {
  const stop = vi.fn(() => none);
  const slot = open(() => ({ ...none, phase: "ask" }), { stop });
  const button = await slot.findByRole("button", { name: WORDS.en.stop });
  button.focus();
  fireEvent.click(button);
  await slot.findByRole("button", { name: WORDS.en.apply });
  expect(stop).toHaveBeenCalledTimes(1);
  await waitFor(() => expect((document.activeElement as HTMLElement).getAttribute("aria-live")).toBe("polite"));
});

test("opening the page leaves the keyboard where it is", async () => {
  const slot = open(() => none);
  await slot.findByRole("button", { name: WORDS.en.apply });
  expect(document.activeElement).toBe(document.body);
});

test("when Cloudroom does not answer, the page says so and tries again", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let down = true;
  const slot = open(() => {
    if (down) throw new Error("down");
    return none;
  });
  await slot.findByText(WORDS.en.unreachable);
  down = false;
  await vi.advanceTimersByTimeAsync(3100);
  await slot.findByRole("button", { name: WORDS.en.apply });
});

test("the language changes with one press, stays, and turns the page", async () => {
  const slot = open(() => none);
  fireEvent.click(await slot.findByRole("button", { name: "العربية" }));
  const button = await slot.findByRole("button", { name: WORDS.ar.apply });
  expect(button.closest("[dir]")!.getAttribute("dir")).toBe("rtl");
  await waitFor(() => expect(kept.get("executive-ui:language")).toBe("ar"));
});

test("only the public interface is used, and the page carries no zod", () => {
  const found = experimental_scanPublicSdkOnly(process.cwd(), {
    allow: [/^react$/, /^@cloudroom-dev\/plugin-sdk(\/.*)?$/, /^@testing-library\/react$/, /^vitest(\/config)?$/],
  });
  expect(found.files).toContain("server.ts");
  expect(found.violations).toEqual([]);
  expect(found.privateDependencies).toEqual([]);
  for (const file of ["app.tsx", "src/words.ts"]) expect(readFileSync(file, "utf8")).not.toMatch(/from "zod"/);
});
