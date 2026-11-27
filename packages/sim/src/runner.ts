import type {
  AppName,
  HttpRequest,
  HttpResponse,
  HttpResult,
  Op,
  ReconcileReport,
  SyncEngine,
} from "@bothways/engine";
import type { Rng } from "./rng.js";
import type { Scheduler, Timer } from "./scheduler.js";

export type Transport = (
  app: AppName,
  request: HttpRequest,
  timeoutMs: number,
  done: (result: HttpResult) => void,
) => void;

/**
 * Runs the engine's generators on the simulator: effects become scheduled events. A crash drops
 * every running job mid-step (their store survives); a restart picks the queue up again.
 */
export class EngineRunner {
  private epoch = 0;
  private running = 0;
  private wake: Timer | null = null;
  private sweeping = false;
  up = true;
  onActivity: () => void = () => {};

  constructor(
    private readonly sched: Scheduler,
    private readonly rng: Rng,
    readonly engine: SyncEngine,
    private readonly transport: Transport,
  ) {}

  /** Starts the catch-up sweeps. */
  start(): void {
    const every = this.engine.config.sweepEveryMs;
    const tick = () => {
      this.sweep();
      this.sched.after(every, tick);
    };
    this.sched.after(every, tick);
    this.pump();
  }

  get busy(): boolean {
    return this.running > 0 || this.sweeping;
  }

  receive(app: AppName, request: HttpRequest): HttpResponse | null {
    if (!this.up) return null;
    const response = this.engine.receiveWebhook(app, request, this.sched.now);
    this.pump();
    return response;
  }

  pump(): void {
    if (!this.up) return;
    while (this.running < this.engine.config.concurrency) {
      const job = this.engine.takeJob(this.sched.now);
      if (!job) break;
      this.running++;
      this.spawn(this.engine.process(job), () => {
        this.running--;
        this.pump();
      });
    }
    this.scheduleWake();
    this.onActivity();
  }

  private scheduleWake(): void {
    const next = this.engine.nextWakeAt();
    if (next === null || next <= this.sched.now) return;
    if (this.wake && this.wake.at <= next) return;
    this.wake?.cancel();
    this.wake = this.sched.at(next, () => {
      this.wake = null;
      this.pump();
    });
  }

  sweep(): void {
    if (!this.up || this.sweeping) return;
    this.sweeping = true;
    this.spawn(this.engine.sweep(), () => {
      this.sweeping = false;
      this.pump();
    });
  }

  reconcile(done: (report: ReconcileReport) => void = () => {}): void {
    if (!this.up) return;
    this.spawn(this.engine.reconcile(), (report) => {
      done(report);
      this.pump();
    });
  }

  crash(): void {
    if (!this.up) return;
    this.epoch++;
    this.up = false;
    this.running = 0;
    this.sweeping = false;
    this.wake?.cancel();
    this.wake = null;
    this.onActivity();
  }

  restart(): void {
    if (this.up) return;
    this.up = true;
    this.engine.recoverAfterCrash();
    this.pump();
  }

  private spawn<T>(op: Op<T>, done: (value: T) => void): void {
    const epoch = this.epoch;
    const step = (input: unknown): void => {
      if (epoch !== this.epoch) return;
      let r = op.next(input);
      while (!r.done) {
        const effect = r.value;
        if (effect.type === "now") {
          r = op.next(this.sched.now);
        } else if (effect.type === "random") {
          r = op.next(this.rng.next());
        } else if (effect.type === "sleep") {
          this.sched.after(effect.ms, () => step(undefined));
          return;
        } else {
          this.transport(effect.app, effect.request, this.engine.config.requestTimeoutMs, step);
          return;
        }
      }
      done(r.value);
    };
    step(undefined);
  }
}
