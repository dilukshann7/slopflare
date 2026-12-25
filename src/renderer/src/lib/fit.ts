/** Which of several buttons stand in one row, if the others go into a menu with the width `more`. The chosen one always stands in the row. */
export function inOneRow(widths: number[], room: number, more: number, chosen: number, gap = 6): Set<number> {
  const all = widths.map((_, i) => i);
  const wide = (list: number[]) => list.reduce((sum, i) => sum + widths[i] + gap, -gap);
  if (wide(all) <= room) return new Set(all);
  const left = room - more - gap;
  const shown: number[] = [];
  for (const i of all) {
    if (wide([...shown, i]) > left) break;
    shown.push(i);
  }
  if (chosen >= 0 && !shown.includes(chosen)) {
    while (shown.length && wide([...shown, chosen]) > left) shown.pop();
    shown.push(chosen);
  }
  return new Set(shown);
}
