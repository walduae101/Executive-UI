import type { RoomPluginApi } from "@cloudroom-dev/plugin-sdk";
import { z } from "zod";
import bundle from "../executive-ui.json";

const SOURCE = "https://github.com/walduae101/Executive-UI";

const MINUTE = 60_000;
/** Loading the two plugin lists of Cloudroom. */
const LOAD_MS = 2 * MINUTE;
/** Cloudroom keeps its card open for ten minutes, after a minute or two of checking the sources. */
const ASK_MS = 15 * MINUTE;
/** Nothing new for this long: probably the rest does not come. */
const QUIET_MS = 5 * MINUTE;
/** Everything is there. Only a setting differs, perhaps because a newer plugin reads it in another way. */
const SETTLED_MS = MINUTE;
/** Cloudroom does not report the end, so late arrivals are still noticed for this long, also with the page closed. */
const WATCH_MS = 30 * MINUTE;

/** Executive Center turns its predecessor off when it takes the board over, so going back turns it on again. */
const PREDECESSOR = "command-center";
/** Project Autosort rewrites this by itself, so it is remembered although the setup does not name it. */
const PROJECT_ORDER = "sidebar.sectionOrder";

type Values = Record<string, unknown>;
interface Wanted {
  id: string;
  enabled: boolean;
  settings: Values;
}
interface Before {
  theme: { themeId: string; faviconColor: string };
  preferences: Values;
  plugins: { id: string; enabled: boolean; settings: Values }[];
}
/** How much of the setup is there. Skills are apart, because their list cannot always be read. */
interface Count {
  parts: number;
  skills: number | null;
}
interface State {
  /** load: the plugin lists. check: Cloudroom looks up the sources. ask: its card is shown. work: parts arrive. */
  stage: "idle" | "load" | "check" | "ask" | "work";
  /** When the stage or the count last changed. */
  since: number;
  problem: Problem | null;
  before: Before | null;
  /** The most that was seen since the button was pressed. */
  most: Count;
  /** Something of the setup has arrived since `before`. */
  changed: boolean;
  /** The person went back before everything had arrived, so Cloudroom may still be adding the rest. */
  unfinished: boolean;
}

const problemSchema = z.enum(["offline", "queue", "refused", "nothing-new", "stopped", "no-app", "back-failed", "too-old"]);
type Problem = z.infer<typeof problemSchema>;

export const statusSchema = z.object({
  /** load: Cloudroom prepares its card. ask: it waits for the person. work: parts are arriving. */
  phase: z.enum(["idle", "load", "ask", "work"]),
  plugins: z.array(z.object({ id: z.string(), on: z.boolean() })),
  skills: z.object({ have: z.number(), all: z.number() }).nullable(),
  /** The theme, the preferences and the settings of the plugins are those of the setup. */
  look: z.boolean(),
  /** Something was changed, and what was there before is remembered. */
  canGoBack: z.boolean(),
  problem: problemSchema.nullable(),
});
export type Status = z.infer<typeof statusSchema>;

const WANTED: Wanted[] = bundle.plugins.map((entry) => ({
  id: entry.id,
  enabled: entry.enabled,
  settings: ("settings" in entry && entry.settings) || {},
}));
const SKILLS = bundle.skills.registryIds.map((id) => id.split("/").at(-1)!);
const LISTS = [...new Set(bundle.plugins.flatMap((p) => ("catalogMarketplaceName" in p ? [p.catalogMarketplaceName] : [])))];
const PREFERENCES: Values = bundle.uiPreferences;

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** States in which a plugin works, or waits only for something of its own such as a sign-in. */
const isUp = (plugin: { status: string; enabled: boolean }) =>
  plugin.enabled && ["running", "degraded", "needs-configuration"].includes(plugin.status);
const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createSetup(room: RoomPluginApi, now: () => number = Date.now, sleep = 2000) {
  const { kv } = room.storage;

  const load = async (): Promise<State> =>
    (await kv.get<State>("state")) ?? {
      stage: "idle",
      since: 0,
      problem: null,
      before: null,
      most: { parts: 0, skills: null },
      changed: false,
      unfinished: false,
    };
  const save = async (state: State) => {
    await kv.set("state", state);
    return state;
  };
  const end = (state: State, problem: Problem | null) => save({ ...state, stage: "idle", since: now(), problem });

  /** Two windows and the answer of Cloudroom may come at once. Each step sees what the one before it wrote. */
  let last: Promise<unknown> = Promise.resolve();
  function inTurn<T>(step: () => Promise<T>): Promise<T> {
    const next = last.then(step);
    last = next.catch(() => undefined);
    return next;
  }

  /** Requests to Cloudroom that this process waits for. After a restart there are none. */
  let asking = 0;
  const watched = (state: State) =>
    state.before !== null && (state.stage !== "idle" || now() - state.since < WATCH_MS);
  let timer: ReturnType<typeof setInterval> | undefined;
  const unwatch = () => {
    clearInterval(timer);
    timer = undefined;
  };
  function watch() {
    timer ??= setInterval(() => {
      inTurn(check).then(({ state }) => watched(state) || unwatch(), () => undefined);
    }, MINUTE);
    timer.unref();
  }
  room.onDispose(unwatch);
  inTurn(async () => {
    const state = await load();
    if (watched(state) || state.stage !== "idle") watch();
  }).catch((error: unknown) => room.log.warn(`The notes could not be read: ${text(error)}`));

  // What is there

  async function look() {
    const [{ plugins }, preferences, theme, skills] = await Promise.all([
      room.sdk.plugins.list(),
      readPreferences(),
      room.sdk.theme.get(),
      readSkills(),
    ]);
    let parts = 0;
    let fits = true;
    const compare = (a: unknown, b: unknown) => (equal(a, b) ? (parts += 1) : (fits = false));
    for (const [key, value] of Object.entries(PREFERENCES)) compare(preferences[key]?.value, value);
    compare([theme.themeId, theme.faviconColor], [bundle.theme.themeId, bundle.theme.faviconColor]);
    // Cloudroom sets these first and at once. Two may differ, in case a newer Cloudroom has them no longer.
    const base = parts >= Object.keys(PREFERENCES).length - 1;
    const shown = await Promise.all(
      WANTED.map(async (wanted) => {
        const there = plugins.find((plugin) => plugin.id === wanted.id);
        const values = there && isUp(there) ? await readSettings(wanted).catch(() => ({}) as Values) : {};
        for (const [key, value] of Object.entries(wanted.settings)) compare(values[key], value);
        const on = there !== undefined && isUp(there);
        if (on) parts += 1;
        return { id: wanted.id, on };
      }),
    );
    const whole = shown.every((plugin) => plugin.on) && (skills === null || skills.have === skills.all);
    return { plugins: shown, skills, base, look: fits, whole, count: { parts, skills: skills?.have ?? null } };
  }

  async function readPreferences() {
    const { preferences } = await room.sdk.system.uiPreferences.list();
    return preferences as Record<string, { value: unknown; revision: number } | undefined>;
  }

  /** Cloudroom knows the settings of a plugin only while it runs. */
  async function readSettings(wanted: Wanted): Promise<Values> {
    const keys = Object.keys(wanted.settings);
    if (keys.length === 0) return {};
    const { values } = await room.sdk.plugins.getSettings({ pluginId: wanted.id });
    return Object.fromEntries(keys.flatMap((key) => (values[key] === undefined ? [] : [[key, values[key]]])));
  }

  /** Cloudroom lists skills for a project. The ones of the whole computer are the same in each. */
  async function readSkills(): Promise<Status["skills"]> {
    try {
      const projects = await room.sdk.projects.list({ includePersonal: true });
      const place = projects.find((project) => project.kind === "personal") ?? projects[0];
      if (!place) return null;
      const { skills } = await room.sdk.skills.list({ projectId: place.id, environmentId: null });
      const names = new Set(skills.map((skill) => skill.name));
      return { have: SKILLS.filter((name) => names.has(name)).length, all: SKILLS.length };
    } catch {
      return null;
    }
  }

  /** Looks at the computer and moves the state on. Always called in turn. */
  async function check() {
    let state = await load();
    const seen = await look();
    if (asking === 0 && state.stage === "load") state = await end(state, null);
    if (asking === 0 && state.stage === "check") state = await save({ ...state, stage: "ask", since: now() });
    const { parts, skills } = seen.count;
    const { most } = state;
    const more = parts > most.parts || (skills !== null && most.skills !== null && skills > most.skills);
    if (watched(state) && more && (state.changed || state.unfinished || seen.base)) {
      const count = { parts: Math.max(parts, most.parts), skills: skills ?? most.skills };
      state = await save({ ...state, stage: "work", since: now(), problem: null, most: count, changed: true });
    } else if (state.stage !== "idle" && most.skills === null && skills !== null) {
      state = await save({ ...state, most: { ...most, skills } });
    }
    // One list of skills that could not be read does not mean that all are there.
    if (skills === null && state.most.skills !== null) seen.whole = false;
    const quiet = now() - state.since;
    if (state.stage === "idle") {
      if (seen.whole && (state.problem === "stopped" || state.problem === "nothing-new")) state = await end(state, null);
    } else if (seen.whole && (seen.look || (state.stage === "work" && quiet > SETTLED_MS))) state = await end(state, null);
    else if (state.stage === "load" && quiet > LOAD_MS) state = await end(state, "offline");
    else if ((state.stage === "check" || state.stage === "ask") && quiet > ASK_MS) state = await end(state, "nothing-new");
    else if (state.stage === "work" && quiet > QUIET_MS) state = await end(state, "stopped");
    return { state, seen };
  }

  async function status(): Promise<Status> {
    const { state, seen } = await check();
    return {
      phase: state.stage === "check" ? "load" : state.stage,
      plugins: seen.plugins,
      skills: seen.skills,
      look: seen.look,
      canGoBack: state.changed && state.before !== null,
      problem: state.problem,
    };
  }

  // Applying

  async function apply(): Promise<Status> {
    const { state, seen } = await check();
    if (state.stage === "idle" || state.stage === "ask") {
      if (typeof room.sdk.cloudroom?.setupApply !== "function") await end(state, "too-old");
      else {
        await save({ ...state, most: seen.count, stage: "load", since: now(), problem: null });
        asking += 1;
        watch();
        // Not awaited: it lasts as long as the downloads. status() reads what has really arrived.
        void request()
          .catch(async (error: unknown) => {
            room.log.warn(`The setup did not start: ${text(error)}`);
            await inTurn(async () => {
              const { state: present } = await check();
              if (present.stage === "load" || present.stage === "check") await end(present, "refused");
            });
          })
          .catch(() => undefined) // The plugin was reloaded. The next one reads the same notes.
          .finally(() => (asking -= 1));
      }
    }
    return status();
  }

  async function request() {
    const loaded = await loadLists();
    await started();
    const ready = await inTurn(async () => {
      // Read before the look at what is there: an approval in between shows there and keeps the older memory.
      const present = await remember();
      const { state, seen } = await check();
      // An earlier card was approved meanwhile, or the person stopped it.
      if (state.stage !== "load") return false;
      if (!loaded) {
        await end(state, "offline");
        return false;
      }
      const before = state.changed && state.before ? state.before : present;
      await save({ ...state, before, most: seen.count, unfinished: false, stage: "check", since: now() });
      return true;
    });
    if (!ready) return;
    try {
      const result = await room.sdk.cloudroom.setupApply({ bundle, author: "walduae101", source: SOURCE });
      // Without the desktop app there is no card, and Cloudroom answers when it has finished. It then refuses
      // the plugins of the community list, because nobody confirmed their sources.
      for (const line of result.errors) {
        if (!/already (installed|exists)/.test(line)) room.log.warn(`Not applied: ${line}`);
      }
      await inTurn(async () => {
        const { state, seen } = await check();
        if (state.stage !== "idle") await end(state, seen.whole ? null : "no-app");
      });
    } catch (error) {
      const { name, code, body } = error as { name?: string; code?: string; body?: { requestId?: string } };
      // Longer than one request may last: Cloudroom goes on without this call.
      const carded = name === "RoomRequestTimeoutError" || (code === "human_click_required" && body?.requestId);
      if (!carded) room.log.warn(`Cloudroom did not take the setup: ${text(error)}`);
      await inTurn(async () => {
        const { state } = await check();
        if (state.stage !== "check") return;
        if (carded) await save({ ...state, stage: "ask", since: now() });
        else await end(state, code === "human_click_required" ? "queue" : "refused");
      });
    }
  }

  /** True when both lists hold plugins, also when they are older copies because there is no connection. */
  async function loadLists(): Promise<boolean> {
    const { marketplaces } = room.sdk.plugins;
    await marketplaces.refresh().catch((error: unknown) => room.log.warn(`The plugin lists did not load: ${text(error)}`));
    const lists = await marketplaces.list();
    return LISTS.every((name) => lists.some((list) => list.name === name && list.entryCount > 0));
  }

  /** A plugin that is just starting can be read and counted in a moment. */
  async function started() {
    for (let i = 0; i < 5; i += 1) {
      const { plugins } = await room.sdk.plugins.list();
      if (!plugins.some((plugin) => plugin.status === "starting" && WANTED.some(({ id }) => id === plugin.id))) return;
      await new Promise((resolve) => setTimeout(resolve, sleep));
    }
  }

  async function remember(): Promise<Before> {
    const tracked = [...WANTED, { id: PREDECESSOR, enabled: false, settings: {} }];
    const [{ plugins }, preferences, theme] = await Promise.all([
      room.sdk.plugins.list(),
      readPreferences(),
      room.sdk.theme.get(),
    ]);
    return {
      theme: { themeId: theme.themeId, faviconColor: theme.faviconColor },
      preferences: Object.fromEntries(
        [...Object.keys(PREFERENCES), PROJECT_ORDER].flatMap((key) =>
          preferences[key] ? [[key, preferences[key].value]] : [],
        ),
      ),
      plugins: await Promise.all(
        tracked.flatMap((wanted) => {
          const there = plugins.find((plugin) => plugin.id === wanted.id);
          if (!there) return [];
          const settings = isUp(there) ? readSettings(wanted) : Promise.resolve({});
          return [settings.then((values) => ({ id: wanted.id, enabled: there.enabled, settings: values }))];
        }),
      ),
    };
  }

  /** The person declined the card, or it has closed and something is still missing. */
  async function stop(): Promise<Status> {
    const { state, seen } = await check();
    if (state.stage !== "idle") await end(state, state.stage === "work" && !seen.whole ? "stopped" : null);
    return status();
  }

  // Going back

  async function goBack(): Promise<Status> {
    const { state } = await check();
    const { before } = state;
    if (!before || !state.changed || state.stage !== "idle") return status();
    let missed = false;
    const attempt = async (what: string, work: () => Promise<unknown>) => {
      try {
        await work();
      } catch (error) {
        missed = true;
        room.log.warn(`Could not put back ${what}: ${text(error)}`);
      }
    };
    const { plugins } = await room.sdk.plugins.list();
    const switchTo = (pluginId: string, enabled: boolean) =>
      attempt(pluginId, () => room.sdk.plugins[enabled ? "enable" : "disable"]({ pluginId }));
    for (const { id } of WANTED) {
      const there = plugins.find((plugin) => plugin.id === id);
      if (!there) continue;
      const was = before.plugins.find((plugin) => plugin.id === id);
      if (was?.enabled && !there.enabled) await switchTo(id, true);
      if (was && Object.keys(was.settings).length > 0) {
        await attempt(`the settings of ${id}`, () => putSettings(id, was.settings));
      }
      if (!was?.enabled && there.enabled && !there.alwaysEnabled) await switchTo(id, false);
    }
    const old = plugins.find((plugin) => plugin.id === PREDECESSOR);
    if (old && !old.enabled && before.plugins.some((plugin) => plugin.id === PREDECESSOR && plugin.enabled)) {
      await switchTo(PREDECESSOR, true);
    }
    await attempt("the theme", () =>
      room.sdk.theme.set(before.theme as Parameters<typeof room.sdk.theme.set>[0] & object),
    );
    const preferences = await readPreferences();
    for (const [key, value] of Object.entries(before.preferences)) {
      const present = preferences[key];
      if (!present || equal(present.value, value)) continue;
      await attempt(key, () =>
        room.sdk.system.uiPreferences.set({ key: key as never, value: value as never, expectedRevision: present.revision }),
      );
    }
    if (missed) await end(state, "back-failed");
    else {
      // The memory stays for a while: a card that is still open could change things again.
      await started();
      const { count } = await look();
      await end({ ...state, changed: false, unfinished: state.problem !== null, most: count }, null);
      watch();
    }
    return status();
  }

  /** Cloudroom refuses all values when one is unknown, for example after an update of the plugin. */
  async function putSettings(pluginId: string, settings: Values) {
    const { schema } = await room.sdk.plugins.getSettings({ pluginId });
    const known = Object.entries(settings).filter(([key]) => key in schema);
    const put = (entries: [string, unknown][]) =>
      room.sdk.plugins.updateSettings({ pluginId, values: Object.fromEntries(entries) as never });
    if (known.length === 0) return;
    try {
      await put(known);
    } catch (error) {
      room.log.warn(`The settings of ${pluginId} go back one by one: ${text(error)}`);
      let kept = 0;
      for (const entry of known) await put([entry]).then(() => (kept += 1), () => undefined);
      if (kept === 0) throw error;
    }
  }

  return {
    status: () => inTurn(status),
    apply: () => inTurn(apply),
    stop: () => inTurn(stop),
    goBack: () => inTurn(goBack),
  };
}
