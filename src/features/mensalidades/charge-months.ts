import { MONTHS } from "@/shared/lib/format";

/** "março a novembro", "janeiro e março a novembro", "março a julho e setembro a novembro". */
export function monthsLabel(months: number[]): string {
  const name = (month: number) => MONTHS[month - 1].toLowerCase();
  const ranges: [number, number][] = [];
  for (const month of [...months].sort((a, b) => a - b)) {
    const last = ranges[ranges.length - 1];
    if (last && month === last[1] + 1) last[1] = month;
    else ranges.push([month, month]);
  }
  const labels = ranges.map(([from, to]) => {
    if (from === to) return name(from);
    return to === from + 1 ? `${name(from)} e ${name(to)}` : `${name(from)} a ${name(to)}`;
  });
  if (!labels.length) return "nenhum mês";
  if (labels.length === 1) return labels[0];
  return `${labels.slice(0, -1).join(", ")} e ${labels[labels.length - 1]}`;
}
