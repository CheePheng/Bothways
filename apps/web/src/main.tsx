import { type AppName, SAFEGUARDS, type SafeguardId } from "@bothways/engine";
import { Rng, randomDeal } from "@bothways/sim";
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BreakPanel, Log, type Note, SafeguardPanel, StatusBar } from "./Controls";
import { EditDialog } from "./EditDialog";
import { How, REPO_URL } from "./How";
import { Proof, proof } from "./Proof";
import { buildRows, rowIndex, summarise } from "./rows";
import { type Edit, Stage, type Traffic, updateTraffic } from "./Stage";
import { nextSweepAt, useSim } from "./sim";
import { type Story, TOUR } from "./stories";
import "./styles.css";

const visitor = new Rng("new-records");

function Wordmark() {
  return (
    <a
      href="#top"
      className="flex items-center gap-2.5 text-[1.125rem] font-extrabold tracking-[-0.01em]"
    >
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="7" fill="#263330" />
        <path d="M5 11h22M5 21h22" stroke="#8FA39C" strokeWidth="2" />
        <circle cx="11" cy="11" r="3.2" fill="#F4F7F5" />
        <circle cx="21" cy="21" r="3.2" fill="#3FBF7F" />
      </svg>
      Bothways
    </a>
  );
}

function App() {
  const sim = useSim();
  const { world } = sim;
  const [edit, setEdit] = useState<Edit>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [watch, setWatch] = useState<{ label: string; text: string } | null>(null);
  const [tour, setTour] = useState<number | null>(null);
  const noteSeq = useRef(0);
  const traffic = useRef<Traffic>({ last: 0, packets: [] });
  const stageRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef(world);
  if (worldRef.current !== world) {
    worldRef.current = world;
    traffic.current = { last: 0, packets: [] };
  }

  const rows = buildRows(world);
  const index = rowIndex(rows);
  updateTraffic(traffic.current, world, (id) => (id ? (index.get(id) ?? null) : null), sim.speed);
  const summary = summarise(rows, world);

  const note = (text: string) => {
    noteSeq.current++;
    setNotes((list) => [...list.slice(-40), { n: noteSeq.current, at: world.now, text }]);
  };

  const runStory = (s: Story) => {
    sim.act(s.run);
    note(`You chose "${s.label}".`);
    const off = SAFEGUARDS.filter((g) => !world.engine.config.safeguards[g.id]).map(
      (g) => `"${g.label}"`,
    );
    setWatch({
      label: s.label,
      text:
        off.length === 0
          ? s.watch
          : `With ${off.join(" and ")} switched off, this won't go as it should. Watch the strip and the log for what goes wrong.`,
    });
    // On a phone the deals are above the buttons: bring them into view to watch.
    if (window.matchMedia("(max-width: 1023px)").matches) {
      stageRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const addRecord = (app: AppName) => {
    const values = randomDeal(visitor, world.now, world.mapping);
    sim.act((w) => (app === "crm" ? w.createInCrm(values) : w.createOnBoards(values)));
    note(`You added "${values.name}" ${app === "crm" ? "in the CRM" : "on the boards"}.`);
  };

  const toggle = (id: SafeguardId, on: boolean) => {
    sim.act((w) => {
      w.engine.config.safeguards[id] = on;
    });
    const label = SAFEGUARD_LABEL.get(id) ?? id;
    note(on ? `You switched "${label}" back on.` : `You switched off "${label}".`);
  };

  // ?thumb (for a portfolio thumbnail): open on the two apps rather than the headline.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("thumb")) {
      stageRef.current?.scrollIntoView({ block: "start" });
    }
  }, []);

  // The guided run: each step makes something happen, then waits while people read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per step; sim's functions are stable.
  useEffect(() => {
    if (tour === null) return;
    const step = TOUR[tour];
    if (!step) return;
    sim.setSpeed(step.speed ?? 1);
    if (step.run) sim.act(step.run);
    const timers: number[] = [];
    if (step.catchUpAfterMs !== undefined) {
      timers.push(
        window.setTimeout(
          () => sim.skip(nextSweepAt(sim.world) + 5_000 - sim.world.now),
          step.catchUpAfterMs,
        ),
      );
    }
    if (step.readMs > 0 && tour < TOUR.length - 1) {
      timers.push(window.setTimeout(() => setTour((t) => (t === null ? t : t + 1)), step.readMs));
    }
    return () => {
      for (const t of timers) window.clearTimeout(t);
    };
  }, [tour]);

  const startTour = () => {
    sim.reset();
    setNotes([]);
    setWatch(null);
    sim.setPaused(false);
    setTour(0);
    stageRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const stopTour = () => {
    setTour(null);
    sim.setSpeed(1);
  };

  const startOver = () => {
    stopTour();
    sim.reset();
    setNotes([]);
    setWatch(null);
  };

  const touring = tour !== null && tour < TOUR.length - 1;
  const step = tour === null ? null : TOUR[tour];
  const a = proof.allOn;

  return (
    <div id="top" className="mx-auto max-w-[96rem] px-4 pb-16 sm:px-6 lg:px-8">
      <header className="flex items-center gap-6 py-5">
        <Wordmark />
        <nav
          className="ml-auto flex gap-5 text-[0.9375rem] font-semibold text-ink-soft"
          aria-label="Sections"
        >
          <a className="hover:text-ink" href="#proof">
            The proof
          </a>
          <a className="hover:text-ink" href="#how">
            How it works
          </a>
          {REPO_URL && (
            <a className="hover:text-ink" href={REPO_URL}>
              Code
            </a>
          )}
        </nav>
      </header>

      <div className="grid items-end gap-x-10 gap-y-5 pt-4 pb-8 lg:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <h1 className="max-w-[22ch] text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.025em] sm:text-[3.25rem]">
            Two apps kept in step, even when things break.
          </h1>
          <p className="mt-4 max-w-[62ch] text-[1.125rem] text-ink-soft">
            Bothways keeps a sales CRM and project boards in step. Change a deal in either app and
            it appears in the other within seconds. Then lose messages, overload the apps or crash
            the sync: it recovers without losing an edit or making a duplicate. It all runs here, in
            your browser.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={startTour}
            className="rounded-lg bg-ink px-5 py-3 text-[1.0625rem] font-bold text-paper hover:bg-strip"
          >
            Watch it handle five failures
          </button>
          <a
            href="#break"
            className="px-2 py-3 font-semibold text-ink underline decoration-line underline-offset-4"
          >
            Or break it yourself
          </a>
        </div>
      </div>

      <div ref={stageRef} className="scroll-mt-4">
        {step && (
          <div
            className="mb-3 flex items-start gap-4 rounded-[10px] bg-strip px-4 py-3 text-token"
            aria-live="polite"
          >
            <p className="min-w-0 flex-1 text-[1.0625rem] leading-snug">{step.caption}</p>
            <button
              type="button"
              onClick={stopTour}
              className="shrink-0 rounded-md px-2.5 py-1 text-[0.875rem] font-semibold text-track ring-1 ring-track/50 hover:text-token"
            >
              {touring ? "Stop the tour" : "Close"}
            </button>
          </div>
        )}
        <StatusBar sim={sim} summary={summary} />
        {watch && !touring && (
          <div className="mt-2 flex items-start gap-3 rounded-[10px] bg-[#fff6dc] px-4 py-2.5 ring-1 ring-[#efd78f]">
            <p className="min-w-0 flex-1 text-[0.9375rem]">
              <span className="font-bold">{watch.label}.</span> {watch.text}
            </p>
            <button
              type="button"
              onClick={() => setWatch(null)}
              className="shrink-0 text-[0.875rem] font-semibold text-ink-soft hover:text-ink"
              aria-label="Hide this note"
            >
              Hide
            </button>
          </div>
        )}
        <div className="mt-3">
          <Stage
            rows={rows}
            world={world}
            traffic={traffic.current}
            onEdit={setEdit}
            onNew={addRecord}
          />
        </div>
      </div>

      <div
        id="break"
        className="mt-10 grid scroll-mt-6 gap-8 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]"
      >
        <div className="grid content-start gap-6">
          <BreakPanel onRun={runStory} disabled={touring} />
          <SafeguardPanel world={world} onToggle={toggle} onRun={runStory} />
          <p className="text-[0.875rem] text-ink-soft">
            Made a mess?{" "}
            <button
              type="button"
              onClick={startOver}
              className="font-semibold text-ink underline underline-offset-4"
            >
              Start over
            </button>{" "}
            with the original deals and every safeguard on.
          </p>
        </div>
        <Log world={world} notes={notes} />
      </div>

      <div className="mt-20">
        <Proof />
      </div>
      <div className="mt-20">
        <How />
      </div>

      <footer className="mt-20 border-t border-line pt-6 text-[0.875rem] text-ink-soft">
        <p className="max-w-[80ch]">
          Bothways is an open-source demonstration. The CRM, the boards, the companies and the
          people are invented, and the numbers above come from {a.runs.toLocaleString("en-MY")}{" "}
          simulated runs, regenerated on every change.
        </p>
      </footer>

      <EditDialog
        world={world}
        edit={edit}
        onClose={() => setEdit(null)}
        onSaved={(text) => {
          note(text);
          sim.act(() => {});
        }}
      />
    </div>
  );
}

const SAFEGUARD_LABEL = new Map<string, string>(SAFEGUARDS.map((s) => [s.id, s.label]));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
