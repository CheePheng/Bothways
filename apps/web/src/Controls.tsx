import type { AuditEvent } from "@bothways/engine";
import { SAFEGUARDS, type SafeguardId } from "@bothways/engine";
import type { World } from "@bothways/sim";
import { useState } from "react";
import { clock, clockWithDay } from "./format";
import type { Summary } from "./rows";
import { nextSweepAt, type Sim } from "./sim";
import { GROUPS, STORIES, type Story, story } from "./stories";

// ---------- Status ----------

export function StatusBar({ sim, summary }: { sim: Sim; summary: Summary }) {
  const { world } = sim;
  const off = SAFEGUARDS.filter((s) => !world.engine.config.safeguards[s.id]);
  const busy = world.engine.hasWork() || world.runner.busy;
  let tone: "good" | "warn" | "bad" = "good";
  let text = `In step: all ${summary.deals} deals match`;
  if (!world.runner.up) {
    tone = "bad";
    text = "The sync is down";
  } else if (summary.held > 0) {
    tone = "bad";
    text = `Needs a person: ${summary.held} ${summary.held === 1 ? "deal is" : "deals are"} on hold`;
  } else if (summary.differing > 0 && busy) {
    tone = "warn";
    text = `Catching up: ${summary.differing} ${summary.differing === 1 ? "deal differs" : "deals differ"}`;
  } else if (summary.differing > 0) {
    tone = "bad";
    text = `Out of step: ${summary.differing} ${summary.differing === 1 ? "deal differs" : "deals differ"}. Next catch-up at ${clock(nextSweepAt(world))}`;
  } else if (busy) {
    tone = "warn";
    text = `In step, finishing ${world.engine.store.queue.length} queued ${world.engine.store.queue.length === 1 ? "change" : "changes"}`;
  }
  const dot = { good: "bg-clear", warn: "bg-amber", bad: "bg-stop" }[tone];
  const speeds = [
    { value: 1, label: "Real time" },
    { value: 10, label: "10×" },
    { value: 60, label: "60×" },
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[10px] bg-paper px-4 py-2.5 ring-1 ring-line">
      <p className="flex min-w-0 items-center gap-2 font-semibold" aria-live="polite">
        <span className={`size-3 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
        <span>{text}</span>
      </p>
      {off.length > 0 && (
        <p className="rounded-full bg-[#fde3e3] px-2.5 py-0.5 text-[0.8125rem] font-semibold text-bad">
          {off.length === 1 ? `Safeguard off: ${off[0]!.label}` : `${off.length} safeguards off`}
        </p>
      )}
      <div className="ml-auto flex flex-wrap items-center gap-2 text-[0.875rem]">
        <span className="tnum text-ink-soft" title="The simulated clock, Kuala Lumpur time">
          {clockWithDay(world.now)}
        </span>
        <button
          type="button"
          onClick={() => sim.setPaused(!sim.paused)}
          className="rounded-md px-2.5 py-1 font-semibold ring-1 ring-line hover:bg-line-soft"
        >
          {sim.paused ? "Play" : "Pause"}
        </button>
        <fieldset className="m-0 flex min-w-0 overflow-hidden rounded-md border-0 p-0 ring-1 ring-line">
          <legend className="sr-only">Speed</legend>
          {speeds.map((s) => (
            <button
              key={s.value}
              type="button"
              aria-pressed={sim.speed === s.value}
              onClick={() => sim.setSpeed(s.value)}
              className={`px-2.5 py-1 font-semibold ${sim.speed === s.value ? "bg-ink text-paper" : "hover:bg-line-soft"}`}
            >
              {s.label}
            </button>
          ))}
        </fieldset>
        <button
          type="button"
          onClick={() => sim.skip(nextSweepAt(world) + 5_000 - world.now)}
          className="rounded-md px-2.5 py-1 font-semibold ring-1 ring-line hover:bg-line-soft"
        >
          Skip to the next catch-up
        </button>
      </div>
    </div>
  );
}

// ---------- Breaking things ----------

export function BreakPanel({ onRun, disabled }: { onRun: (s: Story) => void; disabled: boolean }) {
  return (
    <section aria-labelledby="break-heading">
      <h2 id="break-heading" className="text-[1.375rem] font-extrabold tracking-[-0.01em]">
        Break it yourself
      </h2>
      <p className="mt-1 max-w-[60ch] text-ink-soft">
        Each button makes a change and breaks something on the way. Then watch the deals and the
        log.
      </p>
      <div className="mt-4 grid gap-5 md:grid-cols-3">
        {GROUPS.map((g) => (
          <div key={g.id}>
            <h3 className="text-[0.875rem] font-bold text-ink-soft">{g.label}</h3>
            <ul className="mt-2 grid gap-1.5">
              {STORIES.filter((s) => s.group === g.id).map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onRun(s)}
                    className="w-full rounded-lg bg-paper px-3 py-2 text-left font-semibold ring-1 ring-line transition-colors hover:bg-ink hover:text-paper disabled:opacity-50 disabled:hover:bg-paper disabled:hover:text-ink"
                  >
                    {s.label}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

// ---------- Safeguards ----------

const TRY: Partial<Record<SafeguardId, string>> = {
  verifySignatures: "forge",
  dedupeEvents: "twice",
  fetchLatest: "order",
  onePerRecord: "both",
  echoSuppression: "twice",
  fieldMerge: "both",
  idempotentCreate: "lose-answer",
  backoff: "busy",
  catchUp: "lose-update",
};

export function SafeguardPanel({
  world,
  onToggle,
  onRun,
}: {
  world: World;
  onToggle: (id: SafeguardId, on: boolean) => void;
  onRun: (s: Story) => void;
}) {
  const sg = world.engine.config.safeguards;
  return (
    <details className="group rounded-[10px] bg-paper ring-1 ring-line open:ring-ink/30">
      <summary className="cursor-pointer list-none px-4 py-3 font-bold marker:hidden">
        <span
          className="mr-2 inline-block transition-transform group-open:rotate-90"
          aria-hidden="true"
        >
          ›
        </span>
        Switch off a safeguard, then break it again
      </summary>
      <div className="border-t border-line-soft px-4 pb-4">
        <p className="mt-3 max-w-[70ch] text-[0.9375rem] text-ink-soft">
          Each safeguard is there for a reason. Switch one off and press the button next to it to
          see what goes wrong without it.
        </p>
        <ul className="mt-3 divide-y divide-line-soft">
          {SAFEGUARDS.map((s) => {
            const tryId = TRY[s.id];
            return (
              <li
                key={s.id}
                className="grid gap-x-4 gap-y-1 py-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center"
              >
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={sg[s.id]}
                    onChange={(e) => onToggle(s.id, e.target.checked)}
                    className="mt-1 size-4 shrink-0 accent-[#1d7f4e]"
                  />
                  <span>
                    <span className={`font-semibold ${sg[s.id] ? "" : "text-bad line-through"}`}>
                      {s.label}
                    </span>
                    <span className="block text-[0.875rem] text-ink-soft">{s.how}</span>
                  </span>
                </label>
                {tryId ? (
                  <button
                    type="button"
                    onClick={() => onRun(story(tryId))}
                    className="justify-self-start rounded-md px-2.5 py-1 text-[0.8125rem] font-semibold ring-1 ring-line hover:bg-line-soft md:justify-self-end"
                  >
                    Try: {story(tryId).label}
                  </button>
                ) : (
                  <p className="text-[0.8125rem] text-ink-soft md:text-right">
                    Shows up in the random runs below
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </details>
  );
}

// ---------- The log ----------

export interface Note {
  n: number;
  at: number;
  text: string;
}

type Entry =
  | { kind: "audit"; key: string; at: number; event: AuditEvent }
  | { kind: "you"; key: string; at: number; text: string };

const QUIET = new Set(["accepted"]);

const TONE = {
  good: { mark: "✓", className: "text-good" },
  info: { mark: "·", className: "text-ink-faint" },
  warn: { mark: "!", className: "text-warn" },
  bad: { mark: "×", className: "text-bad" },
} as const;

export function Log({ world, notes }: { world: World; notes: Note[] }) {
  const [details, setDetails] = useState(false);
  const entries: Entry[] = [
    ...world.audit
      .filter((e) => details || !QUIET.has(e.kind))
      .map((event) => ({ kind: "audit" as const, key: `a${event.n}`, at: event.at, event })),
    ...notes.map((note) => ({
      kind: "you" as const,
      key: `y${note.n}`,
      at: note.at,
      text: note.text,
    })),
  ]
    .sort((x, y) => y.at - x.at || y.key.localeCompare(x.key))
    .slice(0, 80);
  return (
    <section
      aria-labelledby="log-heading"
      className="flex min-h-0 flex-col rounded-[10px] bg-paper ring-1 ring-line"
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line-soft px-4 py-2.5">
        <h2 id="log-heading" className="font-bold">
          What the sync did
        </h2>
        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-[0.8125rem] text-ink-soft">
          <input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} />
          Show requests and webhooks
        </label>
      </header>
      {entries.length === 0 ? (
        <p className="px-4 py-6 text-[0.9375rem] text-ink-soft">
          Nothing yet. Change a deal in either app, or press a button to break something.
        </p>
      ) : (
        <ol className="max-h-[26rem] overflow-y-auto px-4 py-2 text-[0.875rem]">
          {entries.map((entry) => (
            <li key={entry.key} className="grid grid-cols-[4.2rem_1rem_minmax(0,1fr)] gap-1 py-1">
              <span className="tnum text-ink-faint">{clock(entry.at)}</span>
              {entry.kind === "you" ? (
                <>
                  <span className="font-bold text-crm" aria-hidden="true">
                    ›
                  </span>
                  <span className="font-semibold">{entry.text}</span>
                </>
              ) : (
                <>
                  <span
                    className={`font-bold ${TONE[entry.event.tone].className}`}
                    aria-hidden="true"
                  >
                    {TONE[entry.event.tone].mark}
                  </span>
                  <span>
                    {entry.event.text}
                    {details && entry.event.detail && (
                      <span className="mt-0.5 block font-mono text-[0.75rem] text-ink-soft">
                        {entry.event.detail}
                      </span>
                    )}
                  </span>
                </>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
