import { describe, it, expect } from 'vitest';
import { noteSpan, propertySpan, readWeekData, weekNoteWeek } from '../src/weekFiles';
import { planCircleMigration, stripInlineMarkers } from '../src/circleMigration';
import { weekCellsFrom } from '../src/weekCells';

const squares = [
  { key: 'work.png', name: 'Work', color: '#111' },
  { key: 'brgt.png', name: 'Bright', color: '#222' },
  { key: 'rest.png', name: 'Rest', color: '#333' },
];
const keys = squares.map(q => q.key);
const prop = { names: ['circle'], squares };
const read = (name: string, text: string) => readWeekData(async () => text, { name }, keys, prop);

describe('week span from the week property', () => {
  it('a list, no bold line, note named after its last week (11.25 covers 10-11)', async () => {
    const r = await read('11.25.md', '---\ncircle: [work, brgt]\nweek: ["10.25","11.25"]\n---\n10.03.2025');
    expect(r).toEqual({ squares: ['work.png', 'brgt.png'], startWW: 10, endWW: 11 });
  });
  it('a block list', () => {
    expect(propertySpan('---\nweek:\n  - "04.25"\n  - "05.25"\n---\n', 25)).toEqual({ startWW: 4, endWW: 5 });
  });
  it('a string range, with any number of weeks', async () => {
    expect((await read('19.25.md', '---\ncircle: [work, brgt, rest, work]\nweek: "16-17-18-19.25"\n---\nx'))
      .startWW).toBe(16);
    expect(propertySpan('---\nweek: "16-17-18-19.25"\n---\n', 25)).toEqual({ startWW: 16, endWW: 19 });
    expect(propertySpan('---\nweek: "04-05.25"\n---\n', 25)).toEqual({ startWW: 4, endWW: 5 });
  });
  it('quoted and unquoted values read the same', () => {
    for (const v of ['"12-13.25"', "'12-13.25'", '12-13.25']) {
      expect(propertySpan(`---\nweek: ${v}\n---\n`, 25)).toEqual({ startWW: 12, endWW: 13 });
    }
    expect(propertySpan('---\nweek: [10.25, 11.25]\n---\n', 25)).toEqual({ startWW: 10, endWW: 11 });
  });
  it('a year other than the file name is ignored', async () => {
    expect(propertySpan('---\nweek: "10-11.24"\n---\n', 25)).toBeNull();
    expect(propertySpan('---\nweek: ["10.25","11.24"]\n---\n', 25)).toBeNull();
    const r = await read('11.25.md', '---\ncircle: [work, brgt]\nweek: "10-11.24"\n---\nx');
    expect([r.startWW, r.endWW]).toEqual([null, null]);
  });
  it('a value that is not a week is ignored', () => {
    expect(propertySpan('---\nweek: soon\n---\n', 25)).toBeNull();
    expect(propertySpan('---\nweek: []\n---\n', 25)).toBeNull();
  });
  it('the property wins over a bold line that disagrees', async () => {
    const r = await read('11.25.md', '---\ncircle: [work, brgt]\nweek: ["10.25","11.25"]\n---\n**11-12.25**');
    expect([r.startWW, r.endWW]).toEqual([10, 11]);
  });
  it('a bold line still counts when the property is absent or of another year', async () => {
    expect(noteSpan('---\ncircle: [work, brgt]\n---\n**04-05.25**', 25)).toEqual({ startWW: 4, endWW: 5 });
    expect(noteSpan('---\nweek: "04-05.24"\n---\n**04-05.25**', 25)).toEqual({ startWW: 4, endWW: 5 });
  });
  it('neither property nor bold line: the old fallback (no span)', async () => {
    const r = await read('05.25.md', '---\ncircle: [work, brgt]\n---\n03.02.2025');
    expect(r).toEqual({ squares: ['work.png', 'brgt.png'], startWW: null, endWW: null });
  });
  it('circle count != week count: circles read as they are, span from the property', async () => {
    const one = await read('05.25.md', '---\ncircle: work\nweek: "04-05.25"\n---\nx');
    expect(one).toEqual({ squares: ['work.png'], startWW: 4, endWW: 5 });
    const three = await read('05.25.md', '---\ncircle: [work, brgt, rest]\nweek: "04-05.25"\n---\nx');
    expect(three).toEqual({ squares: ['work.png', 'brgt.png', 'rest.png'], startWW: 4, endWW: 5 });
    const none = await read('05.25.md', '---\nweek: "04-05.25"\n---\nx');
    expect(none).toEqual({ squares: [], startWW: 4, endWW: 5 });
  });
});

describe('what weekNoteWeek writes reads back', () => {
  const cases: [string, string, [number, number] | null][] = [
    ['06.28.md', '---\ncircle: work\n---\n06.28 x', [6, 6]],
    ['05.25.md', '---\ncircle: [work, brgt]\n---\n**04-05.25**', [4, 5]],
    ['19.25.md', '---\ncircle: [work, brgt, rest, work]\n---\n16-17-18-19.25', [16, 19]],
  ];
  for (const [name, text, span] of cases) {
    it(name, async () => {
      const week = weekNoteWeek(name, text) as string;
      const written = text.replace('---\n', `---\nweek: "${week}"\n`);
      const r = await read(name, written);
      expect([r.startWW, r.endWW]).toEqual(span);
      expect(weekNoteWeek(name, written)).toBe(week); // stable once written
    });
  }
  it('a note whose property is already a list writes the same range', () => {
    expect(weekNoteWeek('11.25.md', '---\nweek: ["10.25","11.25"]\n---\n')).toBe('10-11.25');
  });
});

describe('circle migration and the bold range line', () => {
  it('keeps the bold line, removing only the inline markers', () => {
    const text = '---\nweek: "04-05.25"\n---\n**04-05.25** <span class="sq sq-work"></span><span class="sq sq-brgt"></span> 27.01.2025';
    const plan = planCircleMigration([{ path: 'W/25/05.25.md', kind: 'week', text }], squares, ['circle'], () => '04-05.25');
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0].week).toBeNull(); // property already there
    const out = stripInlineMarkers(text, plan.items[0].markerLine, squares);
    expect(out.split('\n')[3]).toBe('**04-05.25** 27.01.2025');
  });
  it('works on a note without the bold line', () => {
    const text = '---\nweek: ["10.25","11.25"]\n---\n<span class="sq sq-work"></span><span class="sq sq-brgt"></span> 10.03.2025';
    const plan = planCircleMigration([{ path: 'W/25/11.25.md', kind: 'week', text }], squares, ['circle']);
    expect(plan.items[0].values).toEqual(['work', 'brgt']);
    expect(stripInlineMarkers(text, plan.items[0].markerLine, squares).split('\n')[3]).toBe('10.03.2025');
  });
});

describe('the week grid from notes named after their last week', () => {
  const notes: [string, string][] = [
    ['05.25.md', '---\ncircle: [work, brgt]\nweek: ["04.25","05.25"]\n---\n20.01.2025'],
    ['11.25.md', '---\ncircle: [work, brgt]\nweek: ["10.25","11.25"]\n---\n03.03.2025'],
    ['13.25.md', '---\ncircle: [rest, work]\nweek: "12-13.25"\n---\n17.03.2025'],
    ['19.25.md', '---\ncircle: [work, brgt, rest, work]\nweek: 16-17-18-19.25\n---\n14.04.2025'],
    ['14.25.md', '---\ncircle: brgt\nweek: "14.25"\n---\n31.03.2025'],
  ];
  const grid = async (strip: boolean) => {
    const entries = await Promise.all(notes.map(async ([name, text]) => {
      const t = strip ? text.replace(/^week:.*\n/m, '') : text;
      const r = await read(name, t);
      return { ...r, path: name, ww: parseInt(name, 10), yy: 25 };
    }));
    const year = weekCellsFrom(entries)['25'];
    return Object.fromEntries(Object.entries(year).map(([ww, c]) => [ww, `${c.path} ${c.square}`]));
  };
  it('each week maps to its own note', async () => {
    expect(await grid(false)).toEqual({
      4: '05.25.md work.png', 5: '05.25.md brgt.png',
      10: '11.25.md work.png', 11: '11.25.md brgt.png',
      12: '13.25.md rest.png', 13: '13.25.md work.png',
      14: '14.25.md brgt.png',
      16: '19.25.md work.png', 17: '19.25.md brgt.png', 18: '19.25.md rest.png', 19: '19.25.md work.png',
    });
  });
  it('without the property the old fallback still applies (unchanged from 1.13.0)', async () => {
    const g = await grid(true);
    expect(g[4]).toBeUndefined();
    expect(g[6]).toBe('05.25.md brgt.png'); // forward from the file-name week
  });
});
