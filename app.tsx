import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { definePluginApp, useRpc } from "@cloudroom-dev/plugin-sdk/app";
import type { rpcContract } from "./server";
import type { Status } from "./src/setup";
import { PARTS, SKILL_COUNT, WORDS } from "./src/words";

const REPOSITORY = "https://github.com/walduae101/Executive-UI";
const LANGUAGE_KEY = "executive-ui:language";
const LOG_COMMAND = "room-cli plugin logs executive-ui";
type Language = keyof typeof WORDS;
type Press = "apply" | "stop" | "goBack";

function firstLanguage(): Language {
  let chosen: string | null = null;
  try {
    chosen = localStorage.getItem(LANGUAGE_KEY);
  } catch {
    // Storage is closed. The language of the computer decides.
  }
  if (chosen === "ar" || chosen === "en") return chosen;
  return navigator.language.toLowerCase().startsWith("ar") ? "ar" : "en";
}

const RING = "outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background";
const PRIMARY = `inline-flex min-h-12 items-center justify-center rounded-lg bg-primary px-4 text-base font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60 ${RING}`;
const SECONDARY = `inline-flex min-h-12 items-center justify-center rounded-lg border border-border bg-background px-4 text-base font-medium text-foreground hover:bg-accent disabled:opacity-60 ${RING}`;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function ExecutiveUiPage() {
  const rpc = useRpc<typeof rpcContract>();
  const client = useRef(rpc);
  client.current = rpc;
  const [language, setLanguage] = useState<Language>(firstLanguage);
  const [status, setStatus] = useState<Status | null>(null);
  const [lost, setLost] = useState(false);
  const [answers, setAnswers] = useState(0);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [returned, setReturned] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const words = WORDS[language];

  const ask = useCallback(async (what: "status" | Press): Promise<Status | null> => {
    try {
      const next = await client.current.call(what);
      setStatus(next);
      setLost(false);
      return next;
    } catch {
      setLost(true);
      return null;
    } finally {
      setAnswers((count) => count + 1);
    }
  }, []);

  // Every 3 seconds after the last answer while something happens. Otherwise seldom: an open card can still be approved.
  useEffect(() => {
    const calm = !lost && status?.phase === "idle";
    const timer = setTimeout(() => void ask("status"), answers === 0 ? 0 : calm ? 30_000 : 3000);
    return () => clearTimeout(timer);
  }, [answers]);

  const press = async (what: Press) => {
    pressed.current = true;
    setBusy(true);
    const next = await ask(what);
    setReturned(what === "goBack" && next !== null && next.problem === null && !next.canGoBack);
    setBusy(false);
    setLeaving(false);
  };

  // The pressed button is gone now. The keyboard goes on from the card that took its place.
  useEffect(() => {
    if (pressed.current && !busy && document.activeElement === document.body) card.current?.focus();
  }, [busy, leaving, status?.phase]);

  const changeLanguage = () => {
    const next = language === "ar" ? "en" : "ar";
    setLanguage(next);
    try {
      localStorage.setItem(LANGUAGE_KEY, next);
    } catch {
      // It stays for this visit.
    }
  };

  return (
    <div dir={words.dir} lang={language} className="h-full min-h-0 flex-1 overflow-y-auto text-foreground">
      <div className="mx-auto box-border flex w-full max-w-2xl flex-col gap-6 px-4 py-6">
        <header className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-4">
            <h1 className="text-2xl font-semibold">Executive UI</h1>
            <button type="button" className={SECONDARY} onClick={changeLanguage} lang={language === "ar" ? "en" : "ar"}>
              {words.other}
            </button>
          </div>
          <p className="text-base text-muted-foreground">{words.lead}</p>
        </header>

        <div
          ref={card}
          tabIndex={-1}
          aria-live="polite"
          className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4 outline-hidden"
        >
          {lost ? <p className="text-base">{words.unreachable}</p> : null}
          {status === null ? (
            lost ? null : (
              <p className="text-base text-muted-foreground">{words.working}</p>
            )
          ) : (
            <Action
              status={status}
              words={words}
              busy={busy || lost}
              leaving={leaving}
              returned={returned && !status.canGoBack}
              setLeaving={(next) => {
                pressed.current = true;
                setLeaving(next);
              }}
              press={(what) => void press(what)}
            />
          )}
        </div>

        <Section title={words.changes}>
          <p className="text-base">{words.changesText}</p>
        </Section>
        <Section title={words.stays}>
          <p className="text-base">{words.staysText}</p>
        </Section>
        <Section title={words.know}>
          <ul className="flex list-disc flex-col gap-2 ps-6 text-base">
            {words.knowText.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Section>
        <Section title={words.plugins}>
          <ul className="flex flex-col divide-y divide-border rounded-2xl border border-border bg-card px-4">
            {Object.entries(PARTS).map(([id, part]) => {
              const on = status?.plugins.find((plugin) => plugin.id === id)?.on ?? false;
              return (
                <li key={id} className="flex items-start justify-between gap-4 py-4">
                  <div className="min-w-0">
                    <p className="text-base font-medium">
                      <bdi>{part.name}</bdi>
                    </p>
                    <p className="text-sm text-muted-foreground">{part[language]}</p>
                  </div>
                  {on ? <p className="shrink-0 text-sm font-medium">✓ {words.on}</p> : null}
                </li>
              );
            })}
          </ul>
        </Section>
        <Section title={words.skills}>
          <p className="text-base">{words.skillsText(status?.skills?.all ?? SKILL_COUNT)}</p>
        </Section>
        <a className={`${SECONDARY} self-start`} href={REPOSITORY} target="_blank" rel="noreferrer">
          {words.source}
        </a>
      </div>
    </div>
  );
}

function Action({
  status,
  words,
  busy,
  leaving,
  returned,
  setLeaving,
  press,
}: {
  status: Status;
  words: (typeof WORDS)[Language];
  busy: boolean;
  leaving: boolean;
  /** Going back has just worked. */
  returned: boolean;
  setLeaving: (leaving: boolean) => void;
  press: (what: Press) => void;
}) {
  const { phase, problem, skills } = status;
  const on = status.plugins.filter((plugin) => plugin.on).length;
  const all = status.plugins.length;
  const missing = status.plugins.filter((plugin) => !plugin.on).map((plugin) => PARTS[plugin.id]?.name ?? plugin.id);
  const whole = on === all && (skills === null || skills.have === skills.all);

  const button = (label: string, onClick: () => void, primary = false) => (
    <button type="button" className={primary ? PRIMARY : SECONDARY} disabled={busy} onClick={onClick}>
      {primary && busy ? words.working : label}
    </button>
  );
  const heading = (title: string, line: string) => (
    <div className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-base">{line}</p>
    </div>
  );
  const counts = (
    <p className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-muted-foreground tabular-nums">
      <span>{words.count(on, all)}</span>
      {skills ? <span>{words.skillCount(skills.have, skills.all)}</span> : null}
    </p>
  );
  const reload = button(words.reload, () => window.location.reload(), true);
  const back = status.canGoBack ? button(words.back, () => setLeaving(true)) : null;

  if (leaving) {
    return (
      <>
        <div className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{words.backAsk}</h2>
          <ul className="flex list-disc flex-col gap-2 ps-6 text-base">
            {words.backText.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
        <div className="flex flex-wrap gap-2">
          {button(words.backYes, () => press("goBack"), true)}
          {button(words.cancel, () => setLeaving(false))}
        </div>
      </>
    );
  }

  if (phase === "load") {
    return (
      <>
        {heading(words.loadTitle, words.load)}
        <div className="flex flex-wrap gap-2">{button(words.stop, () => press("stop"))}</div>
      </>
    );
  }

  if (phase === "ask") {
    return (
      <>
        {heading(words.askTitle, words.ask)}
        <div className="flex flex-wrap gap-2">
          {button(words.card, () => press("apply"))}
          {button(words.stop, () => press("stop"))}
        </div>
      </>
    );
  }

  if (phase === "work") {
    const have = on + (skills?.have ?? 0);
    const total = all + (skills?.all ?? 0);
    return (
      <>
        {heading(words.workTitle, words.work)}
        <div
          role="progressbar"
          aria-label={words.workTitle}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={have}
          className="h-2 overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${(have / total) * 100}%` }} />
        </div>
        {counts}
        <div className="flex flex-wrap gap-2">{button(words.stop, () => press("stop"))}</div>
      </>
    );
  }

  if (problem) {
    const arrived = problem === "stopped" || problem === "nothing-new" || problem === "no-app";
    return (
      <>
        <div className="flex flex-col gap-2">
          <p className="text-base">{words.problems[problem]}</p>
          {problem === "refused" || problem === "back-failed" ? (
            <code dir="ltr" className="self-start text-sm select-all">
              {LOG_COMMAND}
            </code>
          ) : null}
          {arrived ? counts : null}
          {arrived && missing.length > 0 && missing.length < 6 ? (
            <p className="text-sm text-muted-foreground">
              {words.missing} <bdi>{missing.join(", ")}</bdi>
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {problem === "back-failed" ? (
            <>
              {button(words.backYes, () => press("goBack"), true)}
              {button(words.apply, () => press("apply"))}
            </>
          ) : (
            <>
              {button(words.again, () => press("apply"), true)}
              {back}
            </>
          )}
        </div>
      </>
    );
  }

  if (returned) {
    return (
      <>
        {heading(words.returned, words.reloadText)}
        <div className="flex flex-wrap gap-2">
          {reload}
          {button(words.apply, () => press("apply"))}
        </div>
      </>
    );
  }

  if (whole && (status.look || status.canGoBack)) {
    return (
      <>
        {heading(words.doneTitle, words.reloadText)}
        <div className="flex flex-wrap gap-2">
          {reload}
          {back}
        </div>
      </>
    );
  }

  return (
    <>
      <p className="text-base">{words.ready(all, skills?.all ?? SKILL_COUNT)}</p>
      <div className="flex flex-wrap gap-2">
        {button(words.apply, () => press("apply"), true)}
        {back}
      </div>
    </>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "executive-ui",
    title: "Executive UI",
    icon: "Palette",
    path: "executive-ui",
    component: ExecutiveUiPage,
  });
});
