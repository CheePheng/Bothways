import {
  type Deal,
  FIELDS,
  formatAmount,
  fromBoards,
  fromCrm,
  MappingError,
  parseAmount,
  STAGES,
  type Stage,
} from "@bothways/engine";
import type { World } from "@bothways/sim";
import { useEffect, useRef, useState } from "react";
import type { Edit } from "./Stage";

const CRM_STAGE: Record<Stage, string> = {
  new: "New",
  qualified: "Qualified",
  proposal: "Proposal",
  won: "Won",
  lost: "Lost",
};

function current(world: World, edit: NonNullable<Edit>): Deal | null {
  try {
    if (edit.app === "crm") {
      const deal = world.crm.deals.get(edit.id);
      return deal ? fromCrm(deal, world.mapping) : null;
    }
    const item = world.boards.items.get(edit.id);
    return item ? fromBoards(item, world.mapping) : null;
  } catch (error) {
    if (error instanceof MappingError) return null;
    throw error;
  }
}

/** Edits one record in one app, as a person using that app would. */
export function EditDialog({
  world,
  edit,
  onClose,
  onSaved,
}: {
  world: World;
  edit: Edit;
  onClose: () => void;
  onSaved: (text: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState<Deal | null>(null);
  const [amountText, setAmountText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (edit) {
      const deal = current(world, edit);
      setForm(deal);
      setAmountText(deal ? formatAmount(deal.amount) : "");
      setProblem(deal ? null : "This record has a value the other app can't translate yet.");
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [edit, world]);

  if (!edit) return <dialog ref={ref} />;
  const crm = edit.app === "crm";
  const m = world.mapping;
  const before = current(world, edit);

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    if (!form || !before) return;
    const amount = parseAmount(amountText);
    if (amount === null || amount < 0) {
      setProblem("Enter the amount as a number, like 12000 or 12000.50.");
      return;
    }
    if (!form.name.trim()) {
      setProblem("The name can't be empty.");
      return;
    }
    const next: Deal = { ...form, name: form.name.trim(), amount };
    const changed: Partial<Deal> = {};
    for (const f of FIELDS)
      if (next[f] !== before[f]) (changed as Record<string, unknown>)[f] = next[f];
    if (Object.keys(changed).length === 0) {
      onClose();
      return;
    }
    if (crm) world.editInCrm(edit.id, changed);
    else world.editOnBoards(edit.id, changed);
    onSaved(`You changed "${next.name}" in ${crm ? "the CRM" : "the boards"}.`);
    onClose();
  };

  const remove = () => {
    if (!before) return;
    world.deleteInCrm(edit.id);
    onSaved(`You deleted "${before.name}" in the CRM.`);
    onClose();
  };

  const field = "mt-1 w-full rounded-md border border-line bg-white px-2.5 py-1.5 text-[0.9375rem]";
  const label = "block text-[0.8125rem] font-semibold text-ink-soft";

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: a click on the backdrop closes it; Escape already does for keyboards.
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-xl border border-line bg-paper p-0 text-ink shadow-2xl backdrop:bg-ink/40"
    >
      <form onSubmit={save} className="p-5">
        <div className="flex items-center gap-2.5">
          <span
            className={`grid size-7 place-items-center rounded-md text-[0.75rem] font-extrabold text-white ${crm ? "bg-crm" : "bg-boards"}`}
            aria-hidden="true"
          >
            {crm ? "S" : "P"}
          </span>
          <h2 className="text-[1.0625rem] font-bold">
            {crm ? "Edit the deal in the CRM" : "Edit the item on the boards"}
          </h2>
        </div>
        <p className="mt-1 text-[0.8125rem] text-ink-soft">
          Save, and watch the change cross the strip to {crm ? "the boards" : "the CRM"}.
        </p>
        {form && (
          <div className="mt-4 grid gap-3">
            <label className={label}>
              Name
              <input
                className={field}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className={label}>
                Amount (RM)
                <input
                  className={`${field} tnum`}
                  inputMode="decimal"
                  value={amountText}
                  onChange={(e) => setAmountText(e.target.value)}
                />
              </label>
              <label className={label}>
                {crm ? "Stage" : "Status"}
                <select
                  className={field}
                  value={form.stage}
                  onChange={(e) => setForm({ ...form, stage: e.target.value as Stage })}
                >
                  {STAGES.map((s) => (
                    <option key={s} value={s}>
                      {crm ? CRM_STAGE[s] : m.boardsLabel[s]}
                    </option>
                  ))}
                </select>
              </label>
              <label className={label}>
                {crm ? "Closes" : "Due"}
                <input
                  className={`${field} tnum`}
                  type="date"
                  value={form.closeDate}
                  onChange={(e) =>
                    e.target.value && setForm({ ...form, closeDate: e.target.value })
                  }
                />
              </label>
              <label className={label}>
                {crm ? "Owner" : "Person"}
                <select
                  className={field}
                  value={form.owner}
                  onChange={(e) => setForm({ ...form, owner: e.target.value })}
                >
                  {m.people.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.boardsName}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        )}
        {problem && <p className="mt-3 text-[0.875rem] text-bad">{problem}</p>}
        <div className="mt-5 flex items-center gap-2">
          {crm && before && (
            <button
              type="button"
              onClick={remove}
              className="mr-auto rounded-md px-2 py-1.5 text-[0.875rem] font-semibold text-bad hover:bg-[#fbe9ea]"
            >
              Delete deal
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded-md px-3 py-1.5 text-[0.875rem] font-semibold text-ink-soft hover:bg-line-soft"
          >
            Cancel
          </button>
          {form && (
            <button
              type="submit"
              className={`rounded-md px-3.5 py-1.5 text-[0.875rem] font-bold text-white ${crm ? "bg-crm" : "bg-boards"}`}
            >
              Save in {crm ? "the CRM" : "the boards"}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
