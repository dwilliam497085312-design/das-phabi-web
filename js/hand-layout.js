// Where each card of your hand goes, so the WHOLE hand fits with every card's rank and suit visible:
// no scrolling. A full hand on a narrow phone is split into two rows. A copy of the app's HandLayout.

export const CARD_WIDTH = 64;
export const CARD_HEIGHT = 92;
const MIN_STEP = 40;
const MAX_STEP = 68;
const SUIT_GAP = 10;
const ROW_STEP = 48;

export function capacity(available) {
  return Math.max(1, 1 + Math.floor((available - CARD_WIDTH) / MIN_STEP));
}

export function minOneRowWidth(count) {
  return count <= 1 ? CARD_WIDTH : CARD_WIDTH + (count - 1) * MIN_STEP;
}

/** Splits the hand into rows; with two rows it prefers to break between two suits near the middle. */
export function splitRows(suitKeys, cap) {
  const n = suitKeys.length;
  if (n === 0) return [];
  if (n <= cap) return [[0, n - 1]];
  const rows = Math.ceil(n / cap);
  if (rows === 2) {
    let best = null;
    for (let i = 1; i < n; i++) {
      if (suitKeys[i] !== suitKeys[i - 1] && i <= cap && n - i <= cap) {
        if (best === null || Math.abs(i * 2 - n) < Math.abs(best * 2 - n)) best = i;
      }
    }
    if (best !== null && Math.abs(best * 2 - n) <= 3) return [[0, best - 1], [best, n - 1]];
  }
  const perRow = Math.ceil(n / rows);
  const out = [];
  for (let r = 0; r < rows; r++) {
    const first = r * perRow;
    const last = Math.min(n, (r + 1) * perRow) - 1;
    if (last >= first) out.push([first, last]);
  }
  return out;
}

/** Places every card: [{ index, x, y }], plus the total height. */
export function layout(suitKeys, available) {
  const rows = splitRows(suitKeys, capacity(available));
  const placements = [];
  rows.forEach(([first, last], rowIndex) => {
    const count = last - first + 1;
    let breaks = 0;
    for (let i = first + 1; i <= last; i++) if (suitKeys[i] !== suitKeys[i - 1]) breaks++;
    let gap = 0;
    let step = 0;
    if (count > 1) {
      const withGaps = (available - CARD_WIDTH - breaks * SUIT_GAP) / (count - 1);
      if (breaks > 0 && withGaps >= MIN_STEP) {
        gap = SUIT_GAP;
        step = withGaps;
      } else {
        step = (available - CARD_WIDTH) / (count - 1);
      }
      step = Math.max(0, Math.min(step, MAX_STEP));
    }
    const rowWidth = CARD_WIDTH + (count - 1) * step + breaks * gap;
    const start = Math.max(0, (available - rowWidth) / 2);
    let gapsSoFar = 0;
    for (let i = first; i <= last; i++) {
      if (i > first && suitKeys[i] !== suitKeys[i - 1]) gapsSoFar++;
      placements.push({ index: i, x: start + (i - first) * step + gapsSoFar * gap, y: rowIndex * ROW_STEP });
    }
  });
  const height = rows.length === 0 ? CARD_HEIGHT : CARD_HEIGHT + (rows.length - 1) * ROW_STEP;
  return { placements, height, rows: rows.length };
}
