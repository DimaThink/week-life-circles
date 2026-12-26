// Circles shared between devices through a plain vault file, so whatever syncs the notes syncs them too.

import { DEFAULT_SQUARES, normalizeSquares, type Settings, type SquareDef } from './config';

/** The settings the sync file carries: the circle lists, never folders or keys. */
export type CircleSet = Pick<Settings, 'squares' | 'daySquaresEnabled' | 'daySquares'>;

/** The file sits next to the week notes. Sync is on exactly while it exists. */
export function circleSyncPath(weekFolder: string): string {
  return `${weekFolder}/circles.json`;
}

export function serializeCircles(s: CircleSet): string {
  return JSON.stringify({
    circles: normalizeSquares(s.squares),
    separateDayCircles: s.daySquaresEnabled,
    dayCircles: normalizeSquares(s.daySquares),
  }, null, 2) + '\n';
}

/** Null when the text is not a complete circles file (half-synced, conflict markers, hand-edited). */
export function parseCircles(text: string): CircleSet | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (raw === null || typeof raw !== 'object') return null;
  const { circles, separateDayCircles, dayCircles } = raw as Record<string, unknown>;
  if (!Array.isArray(circles) || !Array.isArray(dayCircles)) return null;
  return {
    squares: normalizeSquares(circles),
    daySquaresEnabled: separateDayCircles === true,
    daySquares: normalizeSquares(dayCircles),
  };
}

/** The shared list plus circles only this device has; untouched starter circles are not worth adding. */
function joinList(shared: SquareDef[], local: SquareDef[]): SquareDef[] {
  const keys = new Set(shared.map(q => q.key));
  const starter = (q: SquareDef): boolean =>
    DEFAULT_SQUARES.some(d => d.key === q.key && d.name === q.name && d.color === q.color);
  return [...shared, ...local.filter(q => !keys.has(q.key) && !starter(q))];
}

/** First contact of a device with the shared file: nothing made on either side is lost. */
export function joinCircles(shared: CircleSet, local: CircleSet): CircleSet {
  return {
    squares: joinList(shared.squares, local.squares),
    daySquaresEnabled: shared.daySquaresEnabled,
    daySquares: joinList(shared.daySquares, local.daySquares),
  };
}

export interface CircleSyncHost {
  path(): string;
  local(): CircleSet;
  /** File text, or null when there is no such file. */
  read(path: string): Promise<string | null>;
  write(path: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** Has this device already taken the shared circles over? Remembered between runs. */
  joined(): boolean;
  setJoined(v: boolean): Promise<void>;
  /** Replace this device's circles, save them and redraw. */
  adopt(circles: CircleSet): Promise<void>;
}

/** Keeps this device's circles and the shared file equal. Jobs run one at a time. */
export class CircleSync {
  /** Path and circles as of the last exchange; null until the file has been read. */
  private last: { path: string; text: string } | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly host: CircleSyncHost) {}

  /** The file appeared, changed or vanished: take its circles over. */
  pull(): Promise<void> {
    return this.enqueue(() => this.doPull());
  }

  /** Settings were saved: write the circles if they changed here. Never creates the file. */
  push(): Promise<void> {
    return this.enqueue(async () => {
      const path = this.host.path();
      // not read yet, or the week folder changed: the file goes first, so stale circles cannot overwrite it
      if (this.last?.path !== path) { await this.doPull(); return; }
      const text = serializeCircles(this.host.local());
      if (text === this.last.text) return;
      if (await this.host.read(path) === null) { await this.doPull(); return; }
      await this.host.write(path, text);
      this.last = { path, text };
    });
  }

  /** Turn sync on: create the file from this device's circles, or join the one already there. */
  enable(): Promise<void> {
    return this.enqueue(async () => {
      const path = this.host.path();
      if (await this.host.read(path) !== null) { await this.doPull(); return; }
      const text = serializeCircles(this.host.local());
      await this.host.write(path, text);
      this.last = { path, text };
      await this.host.setJoined(true);
    });
  }

  /** Turn sync off everywhere: every device keeps the circles it has. */
  disable(): Promise<void> {
    return this.enqueue(async () => {
      await this.host.remove(this.host.path());
      this.last = null;
      await this.host.setJoined(false);
    });
  }

  private async doPull(): Promise<void> {
    const path = this.host.path();
    const raw = await this.host.read(path);
    if (raw === null) {
      this.last = null;
      if (this.host.joined()) await this.host.setJoined(false);
      return;
    }
    const shared = parseCircles(raw);
    if (!shared) {
      console.warn(`week-life-circles: ${path} is not a valid circles file, keeping this device's circles`);
      return;
    }
    const first = !this.host.joined();
    const next = first ? joinCircles(shared, this.host.local()) : shared;
    const text = serializeCircles(next);
    if (text !== serializeCircles(this.host.local())) await this.host.adopt(next);
    if (text !== serializeCircles(shared)) await this.host.write(path, text);
    this.last = { path, text };
    if (first) await this.host.setJoined(true);
  }

  private enqueue(job: () => Promise<void>): Promise<void> {
    const run = this.queue.then(job);
    this.queue = run.catch(() => undefined);
    return run;
  }
}
