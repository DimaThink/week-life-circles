// Mapping week notes to grid cells (pure; main.ts reads the notes and stores the result).

import type { CellMap } from './config';
import { WEEKS_PER_YEAR } from './calendar';

/** One week note as readWeekData saw it, plus where it lives and the week of its file name. */
export interface WeekEntry {
  squares: string[];
  startWW: number | null;
  endWW: number | null;
  path: string;
  ww: number;
  yy: number;
}

/**
 * The cells of the week grid. A note with several circles also fills the weeks it covers:
 * its span (from the `week` property or the header line) when known, else forward from its
 * week, or backward when a following week has its own note. A note's own week always shows
 * that note; a continuation cell never overwrites one already taken.
 */
export function weekCellsFrom(entries: WeekEntry[]): CellMap {
  const fileMap: Record<string, Record<string, WeekEntry>> = {};
  for (const e of entries) {
    const yyk = String(e.yy);
    if (!fileMap[yyk]) fileMap[yyk] = {};
    fileMap[yyk][String(e.ww)] = e;
  }

  const cells: CellMap = {};
  const setCell = (ww: number, yy: number, square: string | null, path: string, overwrite: boolean): void => {
    if (ww < 1 || ww > WEEKS_PER_YEAR) return;
    const yyk = String(yy), wwk = String(ww);
    if (!cells[yyk]) cells[yyk] = {};
    if (overwrite || !cells[yyk][wwk]) cells[yyk][wwk] = { square: square || null, path };
  };

  // Sub-pass A — continuation cells (no overwrite)
  for (const year of Object.values(fileMap)) {
    for (const { squares, startWW, endWW, path, ww, yy } of Object.values(year)) {
      if (squares.length <= 1) continue;

      let sWW: number, eWW: number;
      if (startWW !== null && endWW !== null) {
        sWW = startWW; eWW = endWW;
      } else {
        let forward = true;
        for (let i = 1; i < squares.length; i++) {
          if (year[String(ww + i)] || ww + i > WEEKS_PER_YEAR) { forward = false; break; }
        }
        sWW = forward ? ww : ww - squares.length + 1;
        eWW = forward ? ww + squares.length - 1 : ww;
      }

      const len = eWW - sWW + 1;
      for (let i = 0; i < Math.min(squares.length, len); i++) setCell(sWW + i, yy, squares[i], path, false);
    }
  }

  // Sub-pass B — direct cells (always overwrite)
  for (const year of Object.values(fileMap)) {
    for (const { squares, startWW, endWW, path, ww, yy } of Object.values(year)) {
      let ownSquare: string | null = squares[0] || null;
      if (squares.length > 1 && startWW !== null && endWW !== null) {
        const idx = ww - startWW;
        if (idx >= 0 && idx < squares.length) ownSquare = squares[idx];
      }
      setCell(ww, yy, ownSquare, path, true);
    }
  }
  return cells;
}
