import type { AppName, HttpRequest, HttpResult } from "./http.js";

/**
 * The engine never does I/O itself. Its work is written as generators that yield these effects,
 * and a runner carries them out: the simulator on a virtual clock and network, or a real server
 * with fetch and timers. That is what makes every failure reproducible from a seed.
 */
export type Effect =
  | { type: "http"; app: AppName; request: HttpRequest }
  | { type: "sleep"; ms: number }
  | { type: "now" }
  | { type: "random" };

export type Op<T> = Generator<Effect, T, unknown>;

export function* call(app: AppName, request: HttpRequest): Op<HttpResult> {
  return (yield { type: "http", app, request }) as HttpResult;
}

export function* sleep(ms: number): Op<void> {
  yield { type: "sleep", ms };
}

export function* now(): Op<number> {
  return (yield { type: "now" }) as number;
}

/** A number in [0, 1). */
export function* random(): Op<number> {
  return (yield { type: "random" }) as number;
}
