import { describe, it, expect, vi } from 'vitest';
import { CircleSync, circleSyncPath, parseCircles, serializeCircles, type CircleSet } from '../src/circleSync';
import { DEFAULT_SETTINGS, DEFAULT_SQUARES, normalizeSettings } from '../src/config';

const DOG = { key: 'dog', name: 'Dog', color: '#ffd700' };
const CAT = { key: 'cat', name: 'Cat', color: '#112233' };
const defaults = () => DEFAULT_SQUARES.map(q => ({ ...q }));
const set = (squares = defaults()): CircleSet => ({ squares, daySquaresEnabled: false, daySquares: defaults() });
const PATH = 'Weeks/circles.json';

/** One device over `files`; share the map between two devices to play the part of a vault sync. */
function device(files: Map<string, string>, circles: CircleSet) {
  const d = { circles, joined: false, path: PATH, writes: 0, adopted: 0 };
  const sync = new CircleSync({
    path: () => d.path,
    local: () => d.circles,
    read: async p => files.get(p) ?? null,
    write: async (p, text) => { d.writes++; files.set(p, text); },
    remove: async p => { files.delete(p); },
    joined: () => d.joined,
    setJoined: async v => { d.joined = v; },
    adopt: async c => { d.adopted++; d.circles = c; },
  });
  return Object.assign(d, { sync, keys: () => d.circles.squares.map(q => q.key) });
}

async function pair(a = set([...defaults(), DOG]), b = set()) {
  const files = new Map<string, string>();
  const pc = device(files, a);
  const phone = device(files, b);
  await pc.sync.enable();
  await phone.sync.pull();
  return { files, pc, phone };
}

describe('circle sync between devices', () => {
  it('a circle added on one device reaches the other', async () => {
    const { pc, phone } = await pair();
    expect(phone.keys()).toContain('dog');
    pc.circles.squares.push(CAT);
    await pc.sync.push();
    await phone.sync.pull();
    expect(phone.circles).toEqual(pc.circles);
  });

  it('deleting, renaming and reordering travel too, in both directions', async () => {
    const { pc, phone } = await pair();
    phone.circles.squares = [{ ...DOG, name: 'Puppy' }, defaults()[0]];
    await phone.sync.push();
    await pc.sync.pull();
    expect(pc.circles.squares).toEqual([{ ...DOG, name: 'Puppy' }, defaults()[0]]);
  });

  it('joining keeps circles of both devices, but not starter circles the shared list lacks', async () => {
    const { pc, phone } = await pair(set([DOG]), set([...defaults(), CAT]));
    expect(phone.keys()).toEqual(['dog', 'cat']);
    await pc.sync.pull();
    expect(pc.keys()).toEqual(['dog', 'cat']);
  });

  it('is off without the file: saving settings never creates it', async () => {
    const files = new Map<string, string>();
    const d = device(files, set());
    await d.sync.pull();
    d.circles.squares.push(DOG);
    await d.sync.push();
    expect(files.size).toBe(0);
    expect(d.keys()).toContain('dog');
  });

  it('stale circles saved before the first read do not overwrite the file', async () => {
    const { files, phone } = await pair();
    const text = files.get(PATH);
    const restarted = device(files, set());
    restarted.joined = true;
    await restarted.sync.push();
    expect(files.get(PATH)).toBe(text);
    expect(restarted.keys()).toEqual(phone.keys());
  });

  it('equal circles cause no writes or redraws (no ping-pong)', async () => {
    const { files, pc, phone } = await pair();
    const before = [pc.writes, pc.adopted, phone.writes, phone.adopted];
    files.set(PATH, JSON.stringify(JSON.parse(files.get(PATH) ?? ''))); // another formatting
    for (const d of [pc, phone]) { await d.sync.pull(); await d.sync.push(); }
    expect([pc.writes, pc.adopted, phone.writes, phone.adopted]).toEqual(before);
  });

  it('a broken file leaves the circles alone', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { files, phone } = await pair();
    const keys = phone.keys();
    for (const bad of ['', '{"circles": [', '{}', 'null', '{"circles":[]}']) {
      files.set(PATH, bad);
      await phone.sync.pull();
      expect(phone.keys()).toEqual(keys);
    }
    warn.mockRestore();
  });

  it('turning it off removes the file and every device keeps its circles', async () => {
    const { files, pc, phone } = await pair();
    await phone.sync.disable();
    await pc.sync.pull();
    expect(files.size).toBe(0);
    expect(pc.joined).toBe(false);
    for (const d of [pc, phone]) expect(d.keys()).toContain('dog');
    pc.circles.squares.push(CAT);
    await pc.sync.push();
    expect(files.size).toBe(0);
  });

  it('follows the file when the week folder is renamed', async () => {
    const { files, pc } = await pair();
    files.set('New/circles.json', files.get(PATH) ?? '');
    files.delete(PATH);
    pc.path = 'New/circles.json';
    await pc.sync.push();
    pc.circles.squares.push(CAT);
    await pc.sync.push();
    expect(files.get('New/circles.json')).toContain('"cat"');
    expect(files.has(PATH)).toBe(false);
  });

  it('a failed write does not block later jobs', async () => {
    const files = new Map<string, string>();
    const d = device(files, set());
    let fail = true;
    const orig = files.set.bind(files);
    files.set = (k, v) => { if (fail) throw new Error('disk'); return orig(k, v); };
    await expect(d.sync.enable()).rejects.toThrow('disk');
    fail = false;
    await d.sync.enable();
    expect(files.has(PATH)).toBe(true);
  });
});

describe('the circles file', () => {
  it('round-trips image circles and the day set', () => {
    const c: CircleSet = {
      squares: [{ key: 'a.png', name: 'A', color: null, image: 'b.png' }, DOG], daySquaresEnabled: true, daySquares: [CAT],
    };
    expect(parseCircles(serializeCircles(c))).toEqual(c);
  });

  it('holds circles only: no Immich key, birth date or folders', () => {
    const s = normalizeSettings({ ...DEFAULT_SETTINGS, immichApiKey: 'SECRET', birthDate: '2000-01-01' });
    const text = serializeCircles(s);
    expect(text).not.toContain('SECRET');
    expect(Object.keys(JSON.parse(text) as object)).toEqual(['circles', 'separateDayCircles', 'dayCircles']);
  });

  it('sits in the week folder', () => expect(circleSyncPath('Weeks')).toBe(PATH));
});
