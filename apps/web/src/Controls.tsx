import type { AuditEvent } from "@bothways/engine";
import { SAFEGUARDS, type SafeguardId, STAGES, type Stage } from "@bothways/engine";
import type { World } from "@bothways/sim";
import { useState } from "react";
import { clock } from "./format";
import type { Summary } from "./rows";
import { nextSweepAt, type Sim } from "./sim";
import { STORIES, type Story, story } from "./stories";

// ---------- Status ----------

export type Tone = "good" | "warn" | "bad";

export function status(world: World, summary: Summary): { tone: Tone; text: string } {
  const busy = world.engine.hasWork() || world.runner.busy;
  const deals = `${summary.deals} ${summary.deals === 1 ? "deal" : "deals"}`;
  if (!world.runner.up)
    return { tone: "bad", text: "Bothways is restarting. Changes will be copied when it's back." };
  if (summary.held > 0) {
    return {
      tone: "bad",
      text: `${summary.held} ${summary.held === 1 ? "deal needs" : "deals need"} your decision`,
    };
  }
  if (summary.differing > 0 && busy) {
    return {
      tone: "warn",
      text: `Copying changes: ${summary.differing} ${summary.differing === 1 ? "deal differs" : "deals differ"} for now`,
    };
  }
  if (summary.differing > 0) {
    return {
      tone: "bad",
      text: `${summary.differing} ${summary.differing === 1 ? "deal differs" : "deals differ"}. The next 10-minute check is at ${clock(nextSweepAt(world)).slice(0, 5)}.`,
    };
  }
  if (busy) return { tone: "warn", text: `All ${deals} match. Finishing up.` };
  return { tone: "good", text: `All ${deals} are in sync` };
}

const DOT: Record<Tone, string> = { good: "bg-clear", warn: "bg-amber", bad: "bg-stop" };

export function StatusBar({ sim, summary }: { sim: Sim; summary: Summary }) {
  const { world } = sim;
  const off = SAFEGUARDS.filter((s) => !world.engine.config.safeguards[s.id]);
  const { tone, text } = status(world, summary);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[10px] bg-paper px-4 py-2.5 ring-1 ring-line">
      <p className="flex min-w-0 items-center gap-2 font-semibold" aria-live="polite">
        <span className={`size-3 shrink-0 rounded-full ${DOT[tone]}`} aria-hidden="true" />
        <span>{text}</span>
      </p>
      {off.length > 0 && (
        <p className="rounded-full bg-[#fde3e3] px-2.5 py-0.5 text-[0.8125rem] font-semibold text-bad">
          {off.length === 1 ? `Protection off: ${off[0]!.label}` : `${off.length} protections off`}
        </p>
      )}
      <div className="ml-auto flex flex-wrap items-center gap-2 text-[0.875rem]">
        <span className="tnum text-ink-soft" title="The demo's own clock, Kuala Lumpur time">
          Demo time {clock(world.now).slice(0, 5)}
        </span>
        <button
          type="button"
          onClick={() => sim.skip(nextSweepAt(world) + 5_000 - world.now)}
          className="rounded-md px-2.5 py-1 font-semibold ring-1 ring-line hover:bg-line-soft"
          title="Jump to Bothways' next 10-minute check"
        >
          Fast-forward 10 minutes
        </button>
      </div>
    </div>
  );
}

// ---------- What happens if…? ----------

export function Scenarios({
  onRun,
  disabled,
  active,
}: {
  onRun: (s: Story) => void;
  disabled: boolean;
  active: string | null;
}) {
  return (
    <section aria-labelledby="scenarios-heading">
      <h2
        id="scenarios-heading"
        className="text-[1.625rem] leading-tight font-extrabold tracking-[-0.015em]"
      >
        What happens if…?
      </h2>
      <p className="mt-1 max-w-[60ch] text-ink-soft">
        Real problems any sync between two apps runs into. Pick one, then watch the two apps above.
      </p>
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {STORIES.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onRun(s)}
              aria-pressed={active === s.id}
              className={`h-full w-full rounded-lg px-3.5 py-2.5 text-left ring-1 transition-colors disabled:opacity-50 ${
                active === s.id
                  ? "bg-ink text-paper ring-ink"
                  : "bg-paper ring-line hover:ring-ink/40"
              }`}
            >
              <span className="block font-bold">{s.title}</span>
              <span
                className={`mt-0.5 block text-[0.875rem] ${active === s.id ? "text-paper/80" : "text-ink-soft"}`}
              >
                {s.situation}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What just happened, in plain words, with whether the apps match again. */
export function Outcome({
  story: s,
  sim,
  summary,
  onClose,
}: {
  story: Story;
  sim: Sim;
  summary: Summary;
  onClose: () => void;
}) {
  const { world } = sim;
  const settled = summary.differing === 0 && summary.held === 0 && world.isQuiet();
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-2 rounded-[10px] bg-[#fff6dc] px-4 py-3 ring-1 ring-[#efd78f]">
      <div className="min-w-0 flex-1">
        <p className="font-bold">
          What happens if {s.title.charAt(0).toLowerCase() + s.title.slice(1)}?
        </p>
        <p className="mt-0.5 max-w-[80ch] text-[0.9375rem]">{s.outcome}</p>
        <p
          className={`mt-1.5 text-[0.875rem] font-semibold ${settled ? "text-good" : "text-warn"}`}
          aria-live="polite"
        >
          {settled
            ? "✓ Both apps match again. Nothing lost, nothing doubled."
            : summary.held > 0
              ? "Waiting for your decision: see “Needs your decision” below."
              : s.needsCatchUp && !world.engine.hasWork()
                ? "Waiting for the 10-minute check."
                : "Working on it…"}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {s.needsCatchUp && !settled && (
          <button
            type="button"
            onClick={() => sim.skip(nextSweepAt(world) + 5_000 - world.now)}
            className="rounded-md bg-ink px-3 py-1.5 text-[0.875rem] font-semibold text-paper"
          >
            Fast-forward 10 minutes
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="text-[0.875rem] font-semibold text-ink-soft hover:text-ink"
        >
          Hide
        </button>
      </div>
    </div>
  );
}

// ---------- Needs your decision ----------

const CRM_STAGE: Record<Stage, string> = {
  new: "New",
  qualified: "Qualified",
  proposal: "Proposal",
  won: "Won",
  lost: "Lost",
};

/** Deals Bothways won't guess about. Offers the fix when a board status was renamed. */
export function Inbox({ world, onSolved }: { world: World; onSolved: (text: string) => void }) {
  const labels = world.boards.options.labels;
  const missing = STAGES.filter((s) => !labels.includes(world.mapping.boardsLabel[s]));
  const unused = labels.filter((l) => !STAGES.some((s) => world.mapping.boardsLabel[s] === l));
  const [choice, setChoice] = useState<string>("");
  const held = [...world.engine.store.held.values()];
  if (held.length === 0 && missing.length === 0) return null;
  const name = (app: string, id: string) =>
    app === "crm" ? world.crm.deals.get(id)?.title : world.boards.items.get(id)?.name;
  const stage = missing[0];

  return (
    <section
      aria-labelledby="inbox-heading"
      className="rounded-[10px] bg-paper ring-2 ring-stop/60"
    >
      <h2 id="inbox-heading" className="border-b border-line-soft px-4 py-2.5 font-bold text-bad">
        Needs your decision
      </h2>
      <ul className="divide-y divide-line-soft px-4">
        {held.map((h) => (
          <li key={h.key} className="py-2.5 text-[0.9375rem]">
            <span className="font-semibold">{name(h.app, h.recordId) ?? "A deal"}</span>: {h.reason}
            .
          </li>
        ))}
      </ul>
      {stage && (
        <form
          className="flex flex-wrap items-center gap-2 border-t border-line-soft px-4 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            const label = choice || unused[0];
            if (!label) return;
            world.mapLabel(stage, label);
            onSolved(
              `You told Bothways that the CRM stage "${CRM_STAGE[stage]}" is "${label}" on the board.`,
            );
          }}
        >
          <label htmlFor="status-choice" className="text-[0.9375rem]">
            The board has no “{world.mapping.boardsLabel[stage]}” status any more. Which status
            means <b>{CRM_STAGE[stage]}</b>?
          </label>
          <select
            id="status-choice"
            value={choice || unused[0] || ""}
            onChange={(e) => setChoice(e.target.value)}
            className="rounded-md border border-line bg-white px-2 py-1"
          >
            {unused.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="rounded-md bg-ink px-3 py-1.5 text-[0.875rem] font-semibold text-paper"
          >
            Use this status
          </button>
        </form>
      )}
      {!stage && held.length > 0 && (
        <div className="border-t border-line-soft px-4 py-3">
          <button
            type="button"
            onClick={() => {
              world.engine.releaseAll(world.now);
              world.runner.pump();
              onSolved("You asked Bothways to try the held deals again.");
            }}
            className="rounded-md bg-ink px-3 py-1.5 text-[0.875rem] font-semibold text-paper"
          >
            Try again
          </button>
        </div>
      )}
    </section>
  );
}

// ---------- For engineers: switching protections off ----------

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
    <div className="rounded-[10px] bg-paper ring-1 ring-line">
      <h3 className="border-b border-line-soft px-4 py-3 font-bold">
        Switch a protection off, then try its situation
      </h3>
      <ul className="divide-y divide-line-soft px-4">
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
                  Try: {story(tryId).title}
                </button>
              ) : (
                <p className="text-[0.8125rem] text-ink-soft md:text-right">
                  Shows up in the random sessions
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------- Activity ----------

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
          What Bothways did
        </h2>
        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-[0.8125rem] text-ink-soft">
          <input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} />
          Show technical details
        </label>
      </header>
      {entries.length === 0 ? (
        <p className="px-4 py-6 text-[0.9375rem] text-ink-soft">
          Nothing yet. Change a deal in either app, or pick a situation.
        </p>
      ) : (
        <ol className="max-h-[26rem] overflow-y-auto px-4 py-2 text-[0.875rem]">
          {entries.map((entry) => (
            <li key={entry.key} className="grid grid-cols-[3rem_1rem_minmax(0,1fr)] gap-1 py-1">
              <span className="tnum text-ink-faint">{clock(entry.at).slice(0, 5)}</span>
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
