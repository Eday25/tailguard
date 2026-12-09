// Interval scheduler for the agent. Deliberately boring: setInterval with
// an overlap guard (a slow cycle skips ticks instead of stacking), an
// immediate first run, and a stop() that waits for nothing it shouldn't.

export interface SchedulerOptions {
  intervalMs: number;
  run: () => Promise<void>;
  runImmediately?: boolean;
  log?: (msg: string) => void;
}

export interface Scheduler {
  stop(): void;
  /** Completed + skipped counts, for logs/tests. */
  stats(): { runs: number; skipped: number; running: boolean };
}

export function startScheduler(opts: SchedulerOptions): Scheduler {
  const log = opts.log ?? (() => {});
  let running = false;
  let runs = 0;
  let skipped = 0;
  let stopped = false;

  const tick = async (): Promise<void> => {
    if (stopped) return;
    if (running) {
      skipped++;
      log(`scheduler: previous cycle still running, skipping tick (${skipped} skipped)`);
      return;
    }
    running = true;
    try {
      await opts.run();
      runs++;
    } catch (e) {
      runs++;
      log(`scheduler: cycle error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void tick(), opts.intervalMs);
  if (opts.runImmediately !== false) void tick();

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
    stats: () => ({ runs, skipped, running }),
  };
}
