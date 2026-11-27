import { START, World } from "@bothways/sim";
import { useCallback, useEffect, useRef, useState } from "react";

export const SECOND = 1_000;
export const MINUTE = 60_000;

export function newWorld(): World {
  return new World({ seed: "demo", deals: 7, record: true, historyLimit: 400 });
}

/** When the next 10-minute catch-up runs. */
export function nextSweepAt(world: World): number {
  const every = world.engine.config.sweepEveryMs;
  return START + Math.floor((world.now - START) / every + 1) * every;
}

export interface Sim {
  world: World;
  /** Bumps whenever the picture may have changed. */
  version: number;
  speed: number;
  setSpeed: (speed: number) => void;
  paused: boolean;
  setPaused: (paused: boolean) => void;
  /** Jumps the clock forward, running everything that happens on the way. */
  skip: (ms: number) => void;
  /** Runs a change to the world and redraws. */
  act: (fn: (world: World) => void) => void;
  reset: () => void;
}

/** Runs the world in real time (times `speed`), redrawing about 20 times a second. */
export function useSim(): Sim {
  const worldRef = useRef<World | null>(null);
  if (!worldRef.current) worldRef.current = newWorld();
  const [version, setVersion] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(false);
  const speedRef = useRef(speed);
  const pausedRef = useRef(paused);
  speedRef.current = speed;
  pausedRef.current = paused;

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    let drawn = 0;
    const tick = (t: number) => {
      const dt = Math.min(250, t - last);
      last = t;
      if (!pausedRef.current) worldRef.current?.advance(dt * speedRef.current);
      if (t - drawn > 50) {
        drawn = t;
        setVersion((v) => v + 1);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  const skip = useCallback((ms: number) => {
    worldRef.current?.advance(ms);
    setVersion((v) => v + 1);
  }, []);

  const act = useCallback((fn: (world: World) => void) => {
    if (worldRef.current) fn(worldRef.current);
    setVersion((v) => v + 1);
  }, []);

  const reset = useCallback(() => {
    worldRef.current = newWorld();
    setVersion((v) => v + 1);
  }, []);

  return {
    world: worldRef.current,
    version,
    speed,
    setSpeed,
    paused,
    setPaused,
    skip,
    act,
    reset,
  };
}
