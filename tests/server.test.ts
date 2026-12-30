import { createFakePluginHost } from "@cloudroom-dev/plugin-sdk/testing";
import { afterEach, expect, test, vi } from "vitest";
import bundle from "../executive-ui.json";
import plugin from "../server";
import { createSetup, type Status } from "../src/setup";
import { PARTS, SKILL_COUNT } from "../src/words";

const MINUTE = 60_000;
type Values = Record<string, unknown>;
interface Computer {
  plugins: Map<string, { id: string; enabled: boolean; status: string; alwaysEnabled: boolean; values: Values }>;
  preferences: Record<string, { value: unknown; revision: number }>;
  theme: { themeId: string; faviconColor: string };
  skills: Set<string>;
  asked: number;
  /** Plugins in the lists of Cloudroom, and whether they can be loaded now. */
  listed: number;
  online: boolean;
  /** Settings that the present version of a plugin does not know. */
  unknown: Set<string>;
  /** Whether the list of skills can be read now. */
  readable: boolean;
}

const disposers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose();
});

/** A computer with a look of its own and two plugins of the setup: one set differently, one switched off. */
function computer(): Computer {
  return {
    plugins: new Map([
      ["homepage", { id: "homepage", enabled: true, status: "running", alwaysEnabled: false, values: homepageBefore() }],
      ["workflows", { id: "workflows", enabled: false, status: "disabled", alwaysEnabled: false, values: {} }],
      ["mine", { id: "mine", enabled: true, status: "running", alwaysEnabled: false, values: { a: 1 } }],
      ["command-center", { id: "command-center", enabled: true, status: "running", alwaysEnabled: false, values: {} }],
    ]),
    preferences: Object.fromEntries(
      [...Object.keys(bundle.uiPreferences), "search.smart", "sidebar.sectionOrder"].map((key) => [key, { value: "mine", revision: 3 }]),
    ),
    theme: { themeId: "night", faviconColor: "red" },
    skills: new Set(["mine"]),
    asked: 0,
    listed: 0,
    online: true,
    unknown: new Set(),
    readable: true,
  };
}
const homepage = bundle.plugins.find((p) => p.id === "homepage")! as { settings: Values };
const homepageBefore = () => Object.fromEntries(Object.keys(homepage.settings).map((key) => [key, "old"]));

/** What Cloudroom does after the approval, one plugin at a time. */
function* arrive(mine: Computer) {
  for (const [key, value] of Object.entries(bundle.uiPreferences)) mine.preferences[key] = { value, revision: 4 };
  mine.theme = { ...bundle.theme };
  yield;
  for (const entry of bundle.plugins) {
    const settings = ("settings" in entry ? entry.settings : {}) as Values;
    const there = mine.plugins.get(entry.id);
    mine.plugins.set(entry.id, {
      id: entry.id,
      enabled: true,
      status: "running",
      alwaysEnabled: false,
      values: { ...there?.values, ...settings },
    });
    // Project Autosort sorts as soon as it runs.
    if (entry.id === "project-autosort") mine.preferences["sidebar.sectionOrder"] = { value: "sorted", revision: 4 };
    if (entry.id === "executive-center") {
      const old = mine.plugins.get("command-center");
      if (old) Object.assign(old, { enabled: false, status: "disabled" });
    }
    yield;
  }
  for (const id of bundle.skills.registryIds) mine.skills.add(id.split("/").at(-1)!);
}

function start(mine: Computer, setupApply: (() => Promise<unknown>) | undefined) {
  let clock = 1_000_000;
  const set = (pluginId: string, enabled: boolean) => {
    const there = mine.plugins.get(pluginId)!;
    there.enabled = enabled;
    there.status = enabled ? "running" : "disabled";
    return { ok: true };
  };
  // As in Cloudroom: settings exist only while the plugin runs.
  const running = (pluginId: string) => {
    const there = mine.plugins.get(pluginId);
    if (there?.status !== "running") throw new Error("HTTP 404: unknown plugin, or plugin is not running");
    return there;
  };
  const { bb, harness } = createFakePluginHost({
    pluginId: "executive-ui",
    sdk: {
      plugins: {
        list: async () => ({ plugins: [...mine.plugins.values()].map(({ values: _values, ...shown }) => ({ ...shown })) }),
        getSettings: async ({ pluginId }: { pluginId: string }) => {
          const values = { ...running(pluginId).values };
          return { values, schema: Object.fromEntries(Object.keys(values).filter((k) => !mine.unknown.has(k)).map((k) => [k, {}])) };
        },
        // As in Cloudroom: one unknown setting, and none is taken.
        updateSettings: async ({ pluginId, values }: { pluginId: string; values: Values }) => {
          const wrong = Object.entries(values).find(([key, value]) => mine.unknown.has(key) || value === "refused");
          if (wrong) throw new Error(`HTTP 422: ${wrong[0]}`);
          Object.assign(running(pluginId).values, values);
          return {};
        },
        marketplaces: {
          refresh: async () => {
            if (!mine.online) throw new Error("no connection");
            mine.listed = 500;
          },
          list: async () => ["room-official", "bb-community"].map((name) => ({ name, entryCount: mine.listed })),
        },
        enable: async ({ pluginId }: { pluginId: string }) => set(pluginId, true),
        disable: async ({ pluginId }: { pluginId: string }) => set(pluginId, false),
      },
      theme: {
        get: async () => mine.theme,
        set: async (next: Computer["theme"]) => (mine.theme = next),
      },
      system: {
        uiPreferences: {
          list: async () => ({ preferences: structuredClone(mine.preferences) }),
          set: async ({ key, value, expectedRevision }: { key: string; value: unknown; expectedRevision: number }) => {
            if (mine.preferences[key]!.revision !== expectedRevision) throw new Error("conflict");
            mine.preferences[key] = { value, revision: expectedRevision + 1 };
          },
        },
      },
      projects: { list: async () => (mine.readable ? [{ id: "proj_personal", kind: "personal" }] : []) },
      skills: { list: async () => ({ skills: [...mine.skills].map((name) => ({ name })) }) },
      ...(setupApply
        ? {
            cloudroom: {
              setupApply: async () => {
                mine.asked += 1;
                return setupApply();
              },
            },
          }
        : {}),
    } as never,
  });
  disposers.push(() => harness.lifecycle.dispose());
  const setup = createSetup(bb, () => clock, 1);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  /** Presses the button and waits until Cloudroom was asked. */
  const press = async () => {
    const answer = await setup.apply();
    await settle();
    return answer;
  };
  return { bb, harness, setup, press, wait: (ms: number) => (clock += ms), settle };
}

/** The desktop app answers a plugin like this, and shows its card. */
const card = async () => {
  throw Object.assign(new Error("HTTP 403"), {
    name: "RoomHttpError",
    status: 403,
    code: "human_click_required",
    body: { requestId: "one" },
  });
};
const on = (status: Status) => status.plugins.filter((p) => p.on).length;

test("with the card: waits, counts what arrives, and is done by itself", async () => {
  const mine = computer();
  const { setup, settle } = start(mine, card);
  expect(await setup.status()).toMatchObject({ phase: "idle", canGoBack: false, problem: null });
  expect(await setup.apply()).toMatchObject({ phase: "load", canGoBack: false });
  await settle();
  expect(await setup.status()).toMatchObject({ phase: "ask", canGoBack: false, problem: null });

  const steps = arrive(mine);
  steps.next();
  expect(await setup.status()).toMatchObject({ phase: "work", canGoBack: true });
  steps.next();
  steps.next();
  expect(on(await setup.status())).toBe(3);
  while (!steps.next().done);
  const end = await setup.status();
  expect(end).toMatchObject({ phase: "idle", look: true, canGoBack: true, problem: null });
  expect(on(end)).toBe(bundle.plugins.length);
  expect(end.skills).toEqual({ have: bundle.skills.registryIds.length, all: bundle.skills.registryIds.length });
});

test("going back brings back exactly what was there, and deletes nothing", async () => {
  const mine = computer();
  const earlier = structuredClone(mine);
  const { setup, press } = start(mine, card);
  await press();
  for (const _ of arrive(mine));
  await setup.status();
  mine.preferences["search.smart"] = { value: "changed since", revision: 9 };
  mine.plugins.get("mine")!.values.a = 2;

  expect(await setup.goBack()).toMatchObject({ phase: "idle", canGoBack: false, problem: null });
  expect(mine.theme).toEqual(earlier.theme);
  for (const key of [...Object.keys(bundle.uiPreferences), "sidebar.sectionOrder"]) expect(mine.preferences[key]!.value).toBe("mine");
  expect(mine.plugins.get("homepage")).toEqual(earlier.plugins.get("homepage"));
  expect(mine.plugins.get("command-center")!.enabled).toBe(true);
  for (const { id } of bundle.plugins) expect(mine.plugins.get(id)!.enabled).toBe(id === "homepage");
  // Neither what the person changed since, nor plugins outside the setup.
  expect(mine.preferences["search.smart"]!.value).toBe("changed since");
  expect(mine.plugins.get("mine")).toMatchObject({ enabled: true, values: { a: 2 } });
  expect(mine.skills.size).toBe(1 + bundle.skills.registryIds.length);
});

test("going back also works when the person switched a plugin off in between", async () => {
  const mine = computer();
  const earlier = structuredClone(mine);
  const { setup, press } = start(mine, card);
  await press();
  for (const _ of arrive(mine));
  await setup.status();
  Object.assign(mine.plugins.get("homepage")!, { enabled: false, status: "disabled" });
  expect(await setup.goBack()).toMatchObject({ canGoBack: false, problem: null });
  expect(mine.plugins.get("homepage")).toEqual(earlier.plugins.get("homepage"));
});

test("applying twice keeps the first memory of what was there", async () => {
  const mine = computer();
  const { setup, press } = start(mine, card);
  await press();
  for (const _ of arrive(mine));
  await setup.status();
  await press();
  await setup.status();
  await setup.goBack();
  expect(mine.theme.themeId).toBe("night");
});

test("what changed while the card waited is what comes back", async () => {
  const mine = computer();
  const { setup, press } = start(mine, card);
  await press();
  mine.theme = { themeId: "forest", faviconColor: "red" };
  await press();
  for (const _ of arrive(mine));
  await setup.status();
  await setup.goBack();
  expect(mine.theme.themeId).toBe("forest");
});

test("a card that nobody approves changes nothing and leaves nothing to go back to", async () => {
  const mine = computer();
  const { setup, press, wait } = start(mine, card);
  await press();
  wait(14 * MINUTE);
  expect(await setup.status()).toMatchObject({ phase: "ask" });
  wait(2 * MINUTE);
  expect(await setup.status()).toMatchObject({ phase: "idle", canGoBack: false, problem: "nothing-new" });
});

test("an approval that comes after the page gave up can still be taken back", async () => {
  for (const giveUp of ["wait", "stop"] as const) {
    const mine = computer();
    const { setup, press, wait } = start(mine, card);
    await press();
    if (giveUp === "stop") expect(await setup.stop()).toMatchObject({ phase: "idle", problem: null, canGoBack: false });
    else wait(16 * MINUTE);
    await setup.status();
    for (const _ of arrive(mine));
    expect(await setup.status()).toMatchObject({ canGoBack: true });
    await setup.goBack();
    expect(mine.theme.themeId).toBe("night");
  }
});

test("the first part after a long wait starts the work", async () => {
  const mine = computer();
  const { setup, press, wait } = start(mine, card);
  await press();
  wait(9 * MINUTE);
  arrive(mine).next();
  expect(await setup.status()).toMatchObject({ phase: "work", problem: null });
  expect(await setup.status()).toMatchObject({ phase: "work", problem: null });
});

test("what the person changes alone is no approval, and the next press still asks", async () => {
  const mine = computer();
  const { setup, press, wait } = start(mine, card);
  await press();
  wait(16 * MINUTE);
  expect(await setup.status()).toMatchObject({ problem: "nothing-new" });
  Object.assign(mine.plugins.get("workflows")!, { enabled: true, status: "running" });
  expect(await setup.status()).toMatchObject({ phase: "idle", canGoBack: false });
  wait(24 * 60 * MINUTE);
  mine.theme = { ...bundle.theme };
  await press();
  expect(await setup.status()).toMatchObject({ phase: "ask", canGoBack: false });
  expect(mine.asked).toBe(2);
  for (const _ of arrive(mine));
  await setup.status();
  await setup.goBack();
  // Both were the person's own choice.
  expect(mine.theme).toEqual(bundle.theme);
  expect(mine.plugins.get("workflows")!.enabled).toBe(true);
});

test("parts that come after going back can be taken back as well", async () => {
  const mine = computer();
  const { setup, press, wait } = start(mine, card);
  await press();
  const steps = arrive(mine);
  for (let i = 0; i < 4; i += 1) steps.next();
  await setup.status();
  expect(await setup.stop()).toMatchObject({ phase: "idle", problem: "stopped", canGoBack: true });
  expect(await setup.goBack()).toMatchObject({ canGoBack: false, problem: null });
  wait(10 * MINUTE);
  steps.next();
  expect(await setup.status()).toMatchObject({ phase: "work", canGoBack: true });
  await setup.stop();
  expect(await setup.goBack()).toMatchObject({ canGoBack: false, problem: null });
  expect(mine.plugins.get("project-palette")!.enabled).toBe(false);
});

test("an approval is noticed while no page is open", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const mine = computer();
  const { setup, press, wait, settle } = start(mine, card);
  await press();
  await setup.stop();
  for (const _ of arrive(mine));
  vi.advanceTimersByTime(MINUTE);
  await settle();
  vi.useRealTimers();
  wait(24 * 60 * MINUTE);
  expect(await setup.status()).toMatchObject({ phase: "idle", problem: null, canGoBack: true });
  await setup.goBack();
  expect(mine.theme.themeId).toBe("night");
});

test("a restart while Cloudroom looks up the sources leaves a way on", async () => {
  const mine = computer();
  const never = start(mine, () => new Promise(() => {}));
  await never.press();
  expect(await never.setup.status()).toMatchObject({ phase: "load" });
  const again = createSetup(never.bb, () => 1_000_000, 1);
  expect(await again.status()).toMatchObject({ phase: "ask" });
});

test("a list of skills that cannot be read once does not end it", async () => {
  const mine = computer();
  const { setup, press } = start(mine, card);
  await press();
  for (const _ of arrive(mine));
  mine.skills = new Set(["mine"]);
  mine.readable = false;
  expect(await setup.status()).toMatchObject({ phase: "work", skills: null });
  mine.readable = true;
  expect(await setup.status()).toMatchObject({ phase: "work", skills: { have: 0 } });
});

test("a second press while the first card is being approved keeps the memory", async () => {
  const mine = computer();
  const { setup, press } = start(mine, card);
  await press();
  const steps = arrive(mine);
  steps.next();
  // Nobody has looked since the approval.
  expect(await press()).toMatchObject({ phase: "work", canGoBack: true });
  expect(mine.asked).toBe(1);
  while (!steps.next().done);
  await setup.status();
  await setup.goBack();
  expect(mine.theme.themeId).toBe("night");
});

test("a plugin that restarts, or a list that cannot be read, is no approval", async () => {
  const mine = computer();
  const { setup, press } = start(mine, card);
  await press();
  const homepageNow = mine.plugins.get("homepage")!;
  homepageNow.status = "starting";
  mine.theme = { themeId: "forest", faviconColor: "red" };
  expect(await setup.status()).toMatchObject({ phase: "ask", canGoBack: false });
  homepageNow.status = "running";
  expect(await setup.status()).toMatchObject({ phase: "ask", canGoBack: false });
});

test("a download that breaks off ends with the missing part, and another try goes on", async () => {
  const mine = computer();
  const { setup, press, wait } = start(mine, card);
  await press();
  const steps = arrive(mine);
  for (let i = 0; i < 5; i += 1) steps.next();
  await setup.status();
  wait(4 * MINUTE);
  expect(await setup.status()).toMatchObject({ phase: "work" });
  wait(2 * MINUTE);
  expect(await setup.status()).toMatchObject({ phase: "idle", problem: "stopped", canGoBack: true });
  await press();
  while (!steps.next().done);
  expect(await setup.status()).toMatchObject({ phase: "idle", problem: null });
  expect(mine.asked).toBe(2);
});

test("late parts are still noticed after a long silence", async () => {
  const mine = computer();
  const { setup, press, wait } = start(mine, card);
  await press();
  const steps = arrive(mine);
  for (let i = 0; i < 5; i += 1) steps.next();
  await setup.status();
  wait(6 * MINUTE);
  expect(await setup.status()).toMatchObject({ phase: "idle", problem: "stopped" });
  wait(10 * MINUTE);
  steps.next();
  expect(await setup.status()).toMatchObject({ phase: "work", problem: null });
  while (!steps.next().done);
  expect(await setup.status()).toMatchObject({ phase: "idle", problem: null, canGoBack: true });
});

test("another try that brings nothing says so and keeps the way back", async () => {
  const mine = computer();
  const { setup, press, wait } = start(mine, card);
  await press();
  for (const _ of arrive(mine));
  mine.skills.delete(bundle.skills.registryIds[0]!.split("/").at(-1)!);
  await setup.status();
  wait(6 * MINUTE);
  expect(await setup.status()).toMatchObject({ problem: "stopped" });
  await press();
  wait(16 * MINUTE);
  expect(await setup.status()).toMatchObject({ phase: "idle", problem: "nothing-new", canGoBack: true });
});

test("a setting that a newer plugin reads differently does not hold it up", async () => {
  const mine = computer();
  const { setup, press, wait } = start(mine, card);
  await press();
  for (const _ of arrive(mine));
  mine.plugins.get("homepage")!.values = {};
  expect(await setup.status()).toMatchObject({ phase: "work" });
  wait(MINUTE + 1000);
  expect(await setup.status()).toMatchObject({ phase: "idle", problem: null, look: false });
});

test("without the card the answer of Cloudroom ends it, also when parts failed", async () => {
  const mine = computer();
  const whole = async () => {
    for (const _ of arrive(mine));
    // Cloudroom also lists what was there already.
    return { applied: [], skipped: [], errors: ["skill impeccable: already installed in Cloudroom"], checklist: {} };
  };
  const first = start(mine, whole);
  await first.press();
  expect(await first.setup.status()).toMatchObject({ phase: "idle", problem: null, canGoBack: true });

  const other = computer();
  const partly = async () => {
    const steps = arrive(other);
    for (let i = 0; i < 4; i += 1) steps.next();
    return { applied: [], skipped: [], errors: ["plugin forage: install refused: confirm the listed source first"], checklist: {} };
  };
  const second = start(other, partly);
  await second.press();
  expect(await second.setup.status()).toMatchObject({ phase: "idle", problem: "no-app", canGoBack: true });
  expect(second.harness.logEntries.some((entry) => JSON.stringify(entry).includes("forage"))).toBe(true);
});

test("a refusal at once says so and leaves nothing to go back to", async () => {
  const refuse = (code: string) => async () => {
    throw Object.assign(new Error("no"), { status: 403, code });
  };
  const refused = start(computer(), refuse("invalid_request"));
  await refused.press();
  expect(await refused.setup.status()).toMatchObject({ phase: "idle", problem: "refused", canGoBack: false });
  // Five other requests wait already, so Cloudroom shows no card for this one.
  const queue = start(computer(), refuse("human_click_required"));
  await queue.press();
  expect(await queue.setup.status()).toMatchObject({ phase: "idle", problem: "queue", canGoBack: false });
});

test("a return that fails in part can be repeated", async () => {
  const mine = computer();
  const { setup, press } = start(mine, card);
  await press();
  for (const _ of arrive(mine));
  await setup.status();
  mine.plugins.get("homepage")!.status = "error";
  expect(await setup.goBack()).toMatchObject({ phase: "idle", problem: "back-failed", canGoBack: true });
  expect(mine.theme.themeId).toBe("night");
  mine.plugins.get("homepage")!.status = "running";
  expect(await setup.goBack()).toMatchObject({ phase: "idle", problem: null, canGoBack: false });
  expect(mine.plugins.get("homepage")!.values).toEqual(homepageBefore());
});

test("a setting that the plugin no longer takes does not stop the others", async () => {
  const mine = computer();
  const [gone, refused, ...others] = Object.keys(homepage.settings);
  mine.plugins.get("homepage")!.values[refused!] = "refused";
  const { setup, press } = start(mine, card);
  await press();
  for (const _ of arrive(mine));
  await setup.status();
  mine.unknown.add(gone!);
  expect(await setup.goBack()).toMatchObject({ problem: null, canGoBack: false });
  for (const key of others) expect(mine.plugins.get("homepage")!.values[key]).toBe("old");
  expect(mine.plugins.get("homepage")!.values[gone!]).toBe(homepage.settings[gone!]);
});

test("a request that lasts longer than Cloudroom waits goes on", async () => {
  const mine = computer();
  const { setup, press } = start(mine, async () => {
    throw Object.assign(new Error("timed out"), { name: "RoomRequestTimeoutError" });
  });
  await press();
  arrive(mine).next();
  expect(await setup.status()).toMatchObject({ phase: "work", problem: null });
});

test("a Cloudroom without this call says that it is too old, and remembers nothing", async () => {
  const { bb } = start(computer(), card);
  const sdk = new Proxy(bb.sdk, { get: (all, area) => (area === "cloudroom" ? undefined : Reflect.get(all, area)) });
  const older = createSetup(new Proxy(bb, { get: (all, key) => (key === "sdk" ? sdk : Reflect.get(all, key)) }));
  expect(await older.apply()).toMatchObject({ phase: "idle", problem: "too-old", canGoBack: false });
});

test("without the lists of plugins nothing is asked and nothing changes", async () => {
  const mine = computer();
  mine.online = false;
  const { setup, press } = start(mine, card);
  await press();
  expect(await setup.status()).toMatchObject({ phase: "idle", problem: "offline", canGoBack: false });
  expect(mine.asked).toBe(0);
  // Older copies of the lists are enough.
  mine.listed = 400;
  await press();
  expect(await setup.status()).toMatchObject({ phase: "ask", problem: null });
});

test("the card can be asked for again", async () => {
  const mine = computer();
  const { setup, press } = start(mine, card);
  await press();
  await press();
  expect(mine.asked).toBe(2);
  expect(await setup.status()).toMatchObject({ phase: "ask" });
});

test("two presses at once ask once", async () => {
  const mine = computer();
  const { setup, settle } = start(mine, card);
  await Promise.all([setup.apply(), setup.apply()]);
  await setup.apply();
  await settle();
  expect(mine.asked).toBe(1);
});

test("the calls of the page answer through the plugin", async () => {
  const mine = computer();
  const { bb, harness, settle } = start(mine, card);
  await plugin(bb);
  expect(await harness.behavior.callRpc("status", null)).toMatchObject({ phase: "idle" });
  expect(await harness.behavior.callRpc("apply", null)).toMatchObject({ phase: "load" });
  await settle();
  expect(await harness.behavior.callRpc("goBack", null)).toMatchObject({ phase: "ask" });
  expect(await harness.behavior.callRpc("stop", null)).toMatchObject({ phase: "idle" });
});

test("the page names every plugin of the setup and no other", () => {
  expect(Object.keys(PARTS)).toEqual(bundle.plugins.map((p) => p.id));
  expect(SKILL_COUNT).toBe(bundle.skills.registryIds.length);
});
