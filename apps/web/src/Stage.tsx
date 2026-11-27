import type { AppName, Deal, Field, Mapping, Stage as StageName } from "@bothways/engine";
import { parseAmount, STAGES } from "@bothways/engine";
import type { Wire, World } from "@bothways/sim";
import { useLayoutEffect, useRef } from "react";
import { initials, money, shortDate } from "./format";
import type { Row, RowState } from "./rows";

const HEAD = 92;
const ROW = 46;

const CRM_STAGE_NAME: Record<StageName, string> = {
  new: "New",
  qualified: "Qualified",
  proposal: "Proposal",
  won: "Won",
  lost: "Lost",
};

const STATUS_STYLE: Record<StageName, string> = {
  new: "bg-[#e4e8e7] text-[#46524e]",
  qualified: "bg-[#dcebfa] text-[#1f5d99]",
  proposal: "bg-[#fbefcf] text-[#855600]",
  won: "bg-[#d8f1e2] text-[#1b6f45]",
  lost: "bg-[#f9e0e1] text-[#a62f35]",
};

export type Edit = { app: AppName; id: string } | null;

function labelStage(m: Mapping, label: string): StageName | undefined {
  return STAGES.find((s) => m.boardsLabel[s] === label);
}

function cell(diff: Set<Field>, field: Field, extra = ""): string {
  return `${extra} ${diff.has(field) ? "differs px-1 -mx-1" : ""}`;
}

// ---------- The two apps ----------

function CrmRow({ row, m, onEdit }: { row: Row; m: Mapping; onEdit: (e: Edit) => void }) {
  const { deal, a, diff } = row;
  if (row.state === "duplicate") {
    return (
      <div className="flex h-full items-center px-4 text-[0.875rem] text-bad">
        Extra: a second board item for the same deal
      </div>
    );
  }
  if (!deal || !a) {
    return (
      <div className="flex h-full items-center px-4 text-[0.875rem] italic text-ink-faint">
        {deal ? "A value the CRM can't show" : "Not in the CRM yet"}
      </div>
    );
  }
  if (deal.archived) {
    return (
      <div className="flex h-full items-center px-4 text-[0.875rem] text-ink-faint">
        <span className="truncate line-through">{deal.title}</span>
        <span className="ml-2 shrink-0">deleted</span>
      </div>
    );
  }
  const person = m.people.find((p) => p.key === a.owner);
  return (
    <button
      type="button"
      onClick={() => onEdit({ app: "crm", id: deal.id })}
      className="grid h-full w-full grid-cols-[minmax(0,1fr)_5.4rem_6.2rem_3.6rem_2rem] items-center gap-2 px-4 text-left text-[0.875rem] hover:bg-crm-wash"
      aria-label={`Edit ${deal.title} in the CRM`}
    >
      <span className={cell(diff, "name", "truncate font-semibold")}>{a.name}</span>
      <span className={cell(diff, "stage", "truncate")}>{CRM_STAGE_NAME[a.stage]}</span>
      <span className={cell(diff, "amount", "tnum text-right")}>{money(a.amount)}</span>
      <span className={cell(diff, "closeDate", "tnum")}>{shortDate(a.closeDate)}</span>
      <span
        className={cell(
          diff,
          "owner",
          "grid size-7 place-items-center rounded-full bg-crm-wash text-[0.6875rem] font-bold text-crm",
        )}
        title={person?.boardsName}
      >
        {initials(person?.boardsName ?? "?")}
      </span>
    </button>
  );
}

function BoardsRow({ row, m, onEdit }: { row: Row; m: Mapping; onEdit: (e: Edit) => void }) {
  const { item, b, diff } = row;
  if (!item) {
    return (
      <div className="flex h-full items-center px-4 text-[0.875rem] italic text-ink-faint">
        {row.state === "deleted" ? "Archived" : "Not on the board yet"}
      </div>
    );
  }
  const stage = labelStage(m, item.columns.status);
  const person = item.columns.person;
  return (
    <button
      type="button"
      onClick={() => onEdit({ app: "boards", id: item.id })}
      className="grid h-full w-full grid-cols-[minmax(0,1fr)_6.2rem_6.4rem_3.6rem_2rem] items-center gap-2 px-4 text-left text-[0.875rem] hover:bg-boards-wash"
      aria-label={`Edit ${item.name} on the boards`}
    >
      <span className={cell(diff, "name", "truncate font-semibold")}>{item.name}</span>
      <span className={cell(diff, "stage")}>
        <span
          className={`pill ${stage ? STATUS_STYLE[stage] : "bg-white text-bad outline-1 outline-bad outline-dashed"}`}
        >
          {item.columns.status}
        </span>
      </span>
      <span className={cell(diff, "amount", "tnum text-right")}>
        {money(b ? b.amount : (parseAmount(item.columns.deal_value) ?? 0))}
      </span>
      <span className={cell(diff, "closeDate", "tnum")}>{shortDate(item.columns.due)}</span>
      <span
        className={cell(
          diff,
          "owner",
          "grid size-7 place-items-center rounded-full bg-boards-wash text-[0.6875rem] font-bold text-boards",
        )}
        title={person}
      >
        {initials(person)}
      </span>
    </button>
  );
}

function AppWindow({
  app,
  rows,
  m,
  onEdit,
  onNew,
}: {
  app: AppName;
  rows: Row[];
  m: Mapping;
  onEdit: (e: Edit) => void;
  onNew: () => void;
}) {
  const crm = app === "crm";
  const count = rows.filter((r) => (crm ? r.deal && !r.deal.archived : r.item)).length;
  return (
    <section className="window overflow-hidden" aria-label={crm ? "Sales CRM" : "Project board"}>
      <header className="flex h-[3.75rem] items-center gap-3 border-b border-line-soft px-4">
        <span
          className={`grid size-8 shrink-0 place-items-center rounded-md text-[0.8125rem] font-extrabold text-white ${crm ? "bg-crm" : "bg-boards"}`}
          aria-hidden="true"
        >
          {crm ? "S" : "P"}
        </span>
        <div className="min-w-0 leading-tight">
          <h2 className="font-bold">{crm ? "Sales CRM" : "Project board"}</h2>
          <p className="text-[0.8125rem] text-ink-soft">
            {count} {crm ? (count === 1 ? "deal" : "deals") : count === 1 ? "item" : "items"}, used
            by {crm ? "the sales team" : "the delivery team"}
          </p>
        </div>
        <button
          type="button"
          onClick={onNew}
          className={`ml-auto rounded-md border px-2.5 py-1 text-[0.8125rem] font-semibold ${crm ? "border-crm/30 text-crm hover:bg-crm-wash" : "border-boards/30 text-boards hover:bg-boards-wash"}`}
        >
          {crm ? "Add a deal" : "Add an item"}
        </button>
      </header>
      <div
        className={`grid h-8 items-center gap-2 border-b border-line-soft px-4 text-[0.75rem] font-semibold text-ink-soft ${crm ? "grid-cols-[minmax(0,1fr)_5.4rem_6.2rem_3.6rem_2rem]" : "grid-cols-[minmax(0,1fr)_6.2rem_6.4rem_3.6rem_2rem]"}`}
        aria-hidden="true"
      >
        <span>{crm ? "Deal" : "Item"}</span>
        <span>{crm ? "Stage" : "Status"}</span>
        <span className="text-right">{crm ? "Amount" : "Value"}</span>
        <span>{crm ? "Closes" : "Due"}</span>
        <span>{crm ? "Owner" : "Person"}</span>
      </div>
      <ul>
        {rows.map((row) => (
          <li
            key={row.key}
            className="border-b border-line-soft last:border-b-0"
            style={{ height: ROW }}
          >
            {crm ? (
              <CrmRow row={row} m={m} onEdit={onEdit} />
            ) : (
              <BoardsRow row={row} m={m} onEdit={onEdit} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- The strip ----------

interface Packet {
  n: number;
  row: string | null;
  from: number;
  to: number;
  color: string;
  ring: boolean;
  lost: boolean;
  pop: boolean;
  duration: number;
  born: number;
}

const EDGE = { crm: 4, boards: 96 } as const;
const CENTRE = 50;
const COLOR = { crm: "#7f9bf5", boards: "#45c7b6", sync: "#f4f7f5", stop: "#e5484d" } as const;

function packetFor(
  w: Wire,
  rowOf: (id: string | null) => string | null,
  speed: number,
): Packet | null {
  const born = performance.now();
  const span = (ms: number) => Math.min(6_000, Math.max(450, ms / speed));
  switch (w.kind) {
    case "webhook":
      return {
        n: w.n,
        row: rowOf(w.recordId),
        from: EDGE[w.app],
        to: CENTRE,
        color: w.forged ? COLOR.stop : COLOR[w.app],
        ring: w.copy > 0,
        lost: false,
        pop: false,
        duration: span(w.arrives - w.at),
        born,
      };
    case "webhook-dropped":
      return {
        n: w.n,
        row: rowOf(w.recordId),
        from: EDGE[w.app],
        to: w.app === "crm" ? 16 : 84,
        color: COLOR.stop,
        ring: false,
        lost: true,
        pop: false,
        duration: 900,
        born,
      };
    case "request":
      return {
        n: w.n,
        row: rowOf(w.recordId),
        from: CENTRE,
        to: EDGE[w.app],
        color: COLOR.sync,
        ring: false,
        lost: w.lost,
        pop: false,
        duration: span(w.arrives - w.at),
        born,
      };
    case "response":
      return {
        n: w.n,
        row: rowOf(w.recordId),
        from: EDGE[w.app],
        to: CENTRE,
        color: typeof w.status === "number" && w.status >= 400 ? COLOR.stop : COLOR.sync,
        ring: true,
        lost: w.status === "lost",
        pop: false,
        duration: span(w.arrives - w.at),
        born,
      };
    case "webhook-result":
      return w.status === 401
        ? {
            n: w.n,
            row: null,
            from: CENTRE,
            to: CENTRE,
            color: COLOR.stop,
            ring: true,
            lost: false,
            pop: true,
            duration: 900,
            born,
          }
        : null;
  }
}

function Dot({ p }: { p: Packet }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mid = (p.from + p.to) / 2;
    const frames: Keyframe[] = p.pop
      ? [
          { left: `${p.from}%`, transform: "scale(0.6)", opacity: 1 },
          { left: `${p.from}%`, transform: "scale(2.6)", opacity: 0 },
        ]
      : p.lost
        ? [
            { left: `${p.from}%`, opacity: 1 },
            { left: `${mid}%`, opacity: 1, backgroundColor: COLOR.stop, offset: 0.75 },
            { left: `${mid}%`, opacity: 0, backgroundColor: COLOR.stop },
          ]
        : [{ left: `${p.from}%` }, { left: `${p.to}%` }];
    const animation = el.animate(frames, {
      duration: p.duration,
      easing: "linear",
      fill: "forwards",
    });
    return () => animation.cancel();
  }, [p]);
  return (
    <span
      ref={ref}
      className="packet"
      style={{
        left: `${p.from}%`,
        background: p.ring ? "transparent" : p.color,
        boxShadow: p.ring ? `inset 0 0 0 2px ${p.color}` : undefined,
      }}
    />
  );
}

const NODE: Record<RowState, { className: string; label: string }> = {
  "in-step": { className: "bg-clear", label: "In step" },
  queued: { className: "bg-amber", label: "Queued" },
  working: { className: "bg-amber animate-pulse", label: "Syncing" },
  waiting: { className: "bg-transparent ring-2 ring-amber", label: "Waiting to try again" },
  held: { className: "bg-stop rounded-[2px]", label: "Needs a person" },
  differs: { className: "bg-stop", label: "Different in the two apps" },
  "only-crm": { className: "bg-stop", label: "Only in the CRM" },
  "only-boards": { className: "bg-stop", label: "Only on the board" },
  duplicate: { className: "bg-stop", label: "Duplicate" },
  deleted: { className: "bg-stop", label: "Deleted in the CRM" },
};

export interface Traffic {
  last: number;
  packets: Packet[];
}

/** New traffic since the last draw becomes packets; old ones expire. */
export function updateTraffic(
  traffic: Traffic,
  world: World,
  rowOf: (id: string | null) => string | null,
  speed: number,
): void {
  const now = performance.now();
  traffic.packets = traffic.packets.filter((p) => now - p.born < p.duration + 150);
  const fresh: Wire[] = [];
  for (let i = world.wire.length - 1; i >= 0; i--) {
    const w = world.wire[i]!;
    if (w.n <= traffic.last) break;
    fresh.push(w);
  }
  if (fresh.length === 0) return;
  traffic.last = Math.max(traffic.last, ...fresh.map((w) => w.n));
  if (speed > 20) return;
  for (const w of fresh.reverse()) {
    const p = packetFor(w, rowOf, speed);
    if (p && traffic.packets.length < 48) traffic.packets.push(p);
  }
}

function syncStatus(world: World, now: number): string {
  if (!world.runner.up) {
    return world.downUntil
      ? `Restarting, back in ${Math.max(1, Math.ceil((world.downUntil - now) / 1000))} s`
      : "Stopped";
  }
  const paused = (["crm", "boards"] as const).find((app) => world.engine.pausedUntil[app] > now);
  if (paused) {
    const s = Math.ceil((world.engine.pausedUntil[paused] - now) / 1000);
    return `Waiting ${s} s: ${paused === "crm" ? "the CRM" : "the board"} is busy`;
  }
  const running = world.engine.runningCount();
  const queued = world.engine.store.queue.length;
  if (running > 0) return `Copying ${running} change${running === 1 ? "" : "s"}`;
  if (queued > 0) return `${queued} change${queued === 1 ? "" : "s"} waiting to try again`;
  return "Watching for changes";
}

function Strip({ rows, world, traffic }: { rows: Row[]; world: World; traffic: Traffic }) {
  const global = traffic.packets.filter((p) => p.row === null);
  return (
    <section className="strip relative rounded-[10px] px-0" aria-label="Bothways, between the apps">
      <div
        className="relative flex flex-col items-center justify-center px-2 text-center"
        style={{ height: HEAD }}
      >
        <p className="font-bold leading-tight">Bothways</p>
        <p className="text-[0.75rem] leading-snug text-track" aria-live="polite">
          {syncStatus(world, world.now)}
        </p>
        <div className="absolute inset-x-0 bottom-0 h-0">
          {global.map((p) => (
            <Dot key={p.n} p={p} />
          ))}
        </div>
      </div>
      <ul>
        {rows.map((row) => (
          <li
            key={row.key}
            className="relative"
            style={{ height: ROW }}
            title={NODE[row.state].label}
          >
            <span className="track" data-state={row.state} />
            <span
              className={`absolute top-1/2 left-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ${NODE[row.state].className}`}
            />
            {traffic.packets
              .filter((p) => p.row === row.key)
              .map((p) => (
                <Dot key={p.n} p={p} />
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- Small screens: one card per deal ----------

function Card({ row, m, onEdit }: { row: Row; m: Mapping; onEdit: (e: Edit) => void }) {
  const line = (app: AppName, d: Deal | null) => {
    if (!d) {
      return (
        <p className="py-1.5 text-[0.8125rem] italic text-ink-faint">
          {app === "crm" ? "Not in the CRM yet" : "Not on the board yet"}
        </p>
      );
    }
    const id = app === "crm" ? row.deal?.id : row.item?.id;
    return (
      <button
        type="button"
        onClick={() => id && onEdit({ app, id })}
        className="grid w-full grid-cols-[4.2rem_minmax(0,1fr)_auto] items-baseline gap-2 py-1.5 text-left text-[0.8125rem]"
      >
        <span className={`font-semibold ${app === "crm" ? "text-crm" : "text-boards"}`}>
          {app === "crm" ? "CRM" : "Board"}
        </span>
        <span className="truncate">
          <span className={row.diff.has("stage") ? "differs" : ""}>{m.boardsLabel[d.stage]}</span>
          {", "}
          <span className={row.diff.has("closeDate") ? "differs" : ""}>
            {shortDate(d.closeDate)}
          </span>
          {", "}
          <span className={row.diff.has("owner") ? "differs" : ""}>
            {m.people.find((p) => p.key === d.owner)?.boardsName.split(" ")[0]}
          </span>
        </span>
        <span className={`tnum ${row.diff.has("amount") ? "differs" : ""}`}>{money(d.amount)}</span>
      </button>
    );
  };
  return (
    <li className="window px-3.5 py-2.5">
      <div className="flex items-center gap-2">
        <span className={`size-2.5 shrink-0 rounded-full ${NODE[row.state].className}`} />
        <p className={`truncate font-semibold ${row.diff.has("name") ? "differs" : ""}`}>
          {row.a?.name ?? row.b?.name ?? row.deal?.title ?? row.item?.name}
        </p>
        <span className="ml-auto shrink-0 text-[0.75rem] text-ink-soft">
          {NODE[row.state].label}
        </span>
      </div>
      <div className="mt-1 divide-y divide-line-soft">
        {line("crm", row.deal?.archived ? null : row.a)}
        {line("boards", row.b)}
      </div>
    </li>
  );
}

export function Stage({
  rows,
  world,
  traffic,
  onEdit,
  onNew,
}: {
  rows: Row[];
  world: World;
  traffic: Traffic;
  onEdit: (e: Edit) => void;
  onNew: (app: AppName) => void;
}) {
  const m = world.mapping;
  return (
    <>
      <div className="hidden grid-cols-[minmax(0,1fr)_9.5rem_minmax(0,1fr)] items-start gap-2 lg:grid">
        <AppWindow app="crm" rows={rows} m={m} onEdit={onEdit} onNew={() => onNew("crm")} />
        <Strip rows={rows} world={world} traffic={traffic} />
        <AppWindow app="boards" rows={rows} m={m} onEdit={onEdit} onNew={() => onNew("boards")} />
      </div>
      <div className="lg:hidden">
        <div className="mb-2 flex gap-2">
          <button
            type="button"
            onClick={() => onNew("crm")}
            className="rounded-md border border-crm/30 bg-paper px-2.5 py-1 text-[0.8125rem] font-semibold text-crm"
          >
            Add a deal in the CRM
          </button>
          <button
            type="button"
            onClick={() => onNew("boards")}
            className="rounded-md border border-boards/30 bg-paper px-2.5 py-1 text-[0.8125rem] font-semibold text-boards"
          >
            Add an item to the board
          </button>
        </div>
        <ul className="grid gap-2">
          {rows.map((row) => (
            <Card key={row.key} row={row} m={m} onEdit={onEdit} />
          ))}
        </ul>
      </div>
      <p className="mt-2 hidden text-[0.8125rem] text-ink-soft lg:block">
        Each dot is a change on its way:{" "}
        <span className="mx-1 inline-block size-2 rounded-full bg-[#7f9bf5] align-middle" /> from
        the CRM,{" "}
        <span className="mx-1 inline-block size-2 rounded-full bg-[#45c7b6] align-middle" /> from
        the project board,{" "}
        <span className="mx-1 inline-block size-2 rounded-full bg-[#9aa7a3] align-middle" />{" "}
        Bothways checking an app,{" "}
        <span className="mx-1 inline-block size-2 rounded-full bg-stop align-middle" /> lost or
        blocked.
      </p>
    </>
  );
}
