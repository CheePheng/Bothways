import { type AppName, SAFEGUARDS, type SafeguardId } from "@bothways/engine";
import { Rng, randomDeal } from "@bothways/sim";
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Inbox, Log, type Note, Outcome, SafeguardPanel, Scenarios, StatusBar } from "./Controls";
import { EditDialog } from "./EditDialog";
import { Engineers, HowSimple, REPO_URL } from "./How";
import { proof, Reliability } from "./Proof";
import { buildRows, rowIndex, summarise } from "./rows";
import { type Edit, Stage, type Traffic, updateTraffic } from "./Stage";
import { nextSweepAt, useSim } from "./sim";
import { type Story, TOUR } from "./stories";
import "./styles.css";

const visitor = new Rng("new-records");
const SAFEGUARD_LABEL = new Map<string, string>(SAFEGUARDS.map((s) => [s.id, s.label]));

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

/** What the client asked for. The company and its apps are invented. */
function Brief() {
  return (
    <aside className="rounded-[12px] bg-paper px-5 py-4 ring-1 ring-line lg:max-w-[24rem]">
      <h2 className="font-bold">The brief</h2>
      <p className="mt-1 text-[0.9375rem] text-ink-soft">
        A services company asked for one thing that would:
      </p>
      <ul className="mt-2 grid gap-1.5 text-[0.9375rem]">
        {[
          "keep every deal the same in both apps",
          "copy changes both ways within seconds",
          "never lose or double anything, even when something fails",
          "say clearly when a person needs to decide",
        ].map((line) => (
          <li key={line} className="grid grid-cols-[1.1rem_minmax(0,1fr)]">
            <span className="font-bold text-good" aria-hidden="true">
              ✓
            </span>
            {line}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[0.8125rem] text-ink-soft">
        The company, its apps and its deals are invented. Everything runs here, in your browser.
      </p>
    </aside>
  );
}

function App() {
  const sim = useSim();
  const { world } = sim;
  const [edit, setEdit] = useState<Edit>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [active, setActive] = useState<Story | null>(null);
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
    note(`You tried: ${s.title.charAt(0).toLowerCase()}${s.title.slice(1)}.`);
    setActive(s);
    stageRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const addRecord = (app: AppName) => {
    const values = randomDeal(visitor, world.now, world.mapping);
    sim.act((w) => (app === "crm" ? w.createInCrm(values) : w.createOnBoards(values)));
    note(`You added "${values.name}" ${app === "crm" ? "in the CRM" : "to the project board"}.`);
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

  // The guided tour: each step makes something happen, then waits while people read.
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
    setActive(null);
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
    setActive(null);
  };

  const touring = tour !== null && tour < TOUR.length - 1;
  const step = tour === null ? null : TOUR[tour];

  return (
    <div id="top" className="mx-auto max-w-[96rem] px-4 pb-16 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2 py-5">
        <Wordmark />
        <nav
          className="ml-auto flex flex-wrap gap-x-5 gap-y-1 text-[0.9375rem] font-semibold text-ink-soft"
          aria-label="Sections"
        >
          <a className="hover:text-ink" href="#demo">
            Try it
          </a>
          <a className="hover:text-ink" href="#reliability">
            Reliability
          </a>
          <a className="hidden hover:text-ink sm:inline" href="#how">
            How it works
          </a>
          <a className="hidden hover:text-ink sm:inline" href="#engineers">
            For engineers
          </a>
          <a className="hover:text-ink" href={REPO_URL}>
            Code
          </a>
        </nav>
      </header>

      <div className="grid items-end gap-x-12 gap-y-6 pt-4 pb-8 lg:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <h1 className="max-w-[20ch] text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.025em] sm:text-[3.25rem]">
            Your CRM and your project board, always in sync.
          </h1>
          <p className="mt-4 max-w-[60ch] text-[1.125rem] text-ink-soft">
            Sales update deals in the CRM. Delivery works from the project board. Bothways copies
            every change between the two within seconds, so nobody types a deal twice, and it keeps
            going when connections drop, apps go down or two people edit at once.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={startTour}
              className="rounded-lg bg-ink px-5 py-3 text-[1.0625rem] font-bold text-paper hover:bg-strip"
            >
              Take the 1-minute tour
            </button>
            <a
              href="#demo"
              className="px-2 py-3 font-semibold text-ink underline decoration-line underline-offset-4"
            >
              Or try it yourself
            </a>
          </div>
        </div>
        <Brief />
      </div>

      <div id="demo" ref={stageRef} className="scroll-mt-4">
        {step && (
          <div
            className="mb-3 flex items-start gap-4 rounded-[10px] bg-strip px-4 py-3 text-token"
            aria-live="polite"
          >
            <p className="min-w-0 flex-1 text-[1.0625rem] leading-snug">
              {touring && (
                <span className="mr-2 text-track">
                  {tour! + 1} of {TOUR.length - 1}
                </span>
              )}
              {step.caption}
            </p>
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
        {active && !touring && (
          <div className="mt-2">
            <Outcome story={active} sim={sim} summary={summary} onClose={() => setActive(null)} />
          </div>
        )}
        <p className="mt-3 text-[0.9375rem] text-ink-soft">
          Click any deal, in either app, to change it. The change crosses over within seconds.
        </p>
        <div className="mt-2">
          <Stage
            rows={rows}
            world={world}
            traffic={traffic.current}
            onEdit={setEdit}
            onNew={addRecord}
          />
        </div>
      </div>

      <div className="mt-10 grid gap-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-4">
          <Scenarios onRun={runStory} disabled={touring} active={active?.id ?? null} />
          <p className="text-[0.875rem] text-ink-soft">
            Made a mess?{" "}
            <button
              type="button"
              onClick={startOver}
              className="font-semibold text-ink underline underline-offset-4"
            >
              Start over
            </button>{" "}
            with the original deals.
          </p>
        </div>
        <div className="grid content-start gap-4">
          <Inbox
            world={world}
            onSolved={(text) => {
              note(text);
              sim.act(() => {});
            }}
          />
          <Log world={world} notes={notes} />
        </div>
      </div>

      <div className="mt-20">
        <Reliability />
      </div>
      <div className="mt-20">
        <HowSimple />
      </div>
      <div className="mt-20 border-t border-line pt-14">
        <Engineers
          protections={<SafeguardPanel world={world} onToggle={toggle} onRun={runStory} />}
        />
      </div>

      <footer className="mt-20 border-t border-line pt-6 text-[0.875rem] text-ink-soft">
        <p className="max-w-[80ch]">
          Bothways is an open-source demonstration. The company, the CRM, the project board and the
          deals are invented, and the test results come from{" "}
          {proof.allOn.runs.toLocaleString("en-MY")} simulated sessions, regenerated on every
          change.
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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
