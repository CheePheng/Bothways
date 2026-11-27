export interface Timer {
  readonly at: number;
  cancel(): void;
}

interface Entry {
  at: number;
  seq: number;
  fn: () => void;
  cancelled: boolean;
}

/** Thrown when a run uses more events than allowed: something is looping. */
export class BudgetExceeded extends Error {
  constructor(readonly processed: number) {
    super(`event budget exceeded after ${processed} events`);
    this.name = "BudgetExceeded";
  }
}

/**
 * A virtual clock and an event queue. Events at the same time run in the order they were
 * scheduled, so a run depends only on its seed.
 */
export class Scheduler {
  private heap: Entry[] = [];
  private seq = 0;
  processed = 0;
  budget = Number.POSITIVE_INFINITY;

  constructor(public now: number) {}

  at(time: number, fn: () => void): Timer {
    const entry: Entry = { at: Math.max(time, this.now), seq: this.seq++, fn, cancelled: false };
    this.push(entry);
    return {
      at: entry.at,
      cancel: () => {
        entry.cancelled = true;
      },
    };
  }

  after(ms: number, fn: () => void): Timer {
    return this.at(this.now + Math.max(0, ms), fn);
  }

  /** When the next live event is due, or null. */
  nextAt(): number | null {
    while (this.heap[0]?.cancelled) this.pop();
    return this.heap[0]?.at ?? null;
  }

  pending(): number {
    return this.heap.filter((e) => !e.cancelled).length;
  }

  /** Runs every event due up to `until`, then moves the clock to `until`. */
  runUntil(until: number): void {
    for (;;) {
      const next = this.heap[0];
      if (!next || next.at > until) break;
      this.pop();
      if (next.cancelled) continue;
      this.now = next.at;
      if (++this.processed > this.budget) throw new BudgetExceeded(this.processed);
      next.fn();
    }
    if (until > this.now) this.now = until;
  }

  private push(entry: Entry): void {
    const heap = this.heap;
    heap.push(entry);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!before(heap[i]!, heap[parent]!)) break;
      [heap[i], heap[parent]] = [heap[parent]!, heap[i]!];
      i = parent;
    }
  }

  private pop(): Entry | undefined {
    const heap = this.heap;
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0 && last) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let smallest = i;
        if (l < heap.length && before(heap[l]!, heap[smallest]!)) smallest = l;
        if (r < heap.length && before(heap[r]!, heap[smallest]!)) smallest = r;
        if (smallest === i) break;
        [heap[i], heap[smallest]] = [heap[smallest]!, heap[i]!];
        i = smallest;
      }
    }
    return top;
  }
}

function before(a: Entry, b: Entry): boolean {
  return a.at < b.at || (a.at === b.at && a.seq < b.seq);
}
