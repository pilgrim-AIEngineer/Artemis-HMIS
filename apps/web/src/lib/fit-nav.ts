/** Space between two menu links (`gap-1`). */
const GAP = 4;

/**
 * How many links fit in `avail` px, leaving room for "More" when not all do. The current page is
 * always among the shown ones: it takes the last free place when it would fall in "More".
 */
export function fitNav(widths: number[], moreWidth: number, avail: number, current: number) {
  const total = widths.reduce((s, w) => s + w, 0) + GAP * Math.max(0, widths.length - 1);
  if (total <= avail) return widths.map((_, i) => i);
  const all = widths.map((_, i) => i);
  const order = current >= 0 ? [current, ...all.filter((i) => i !== current)] : all;
  const shown: number[] = [];
  let used = moreWidth;
  for (const i of order) {
    const w = widths[i]! + GAP;
    if (used + w > avail && shown.length > 0) break;
    used += w;
    shown.push(i);
  }
  return shown.sort((a, b) => a - b);
}
