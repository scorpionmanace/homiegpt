import type { Check, EvaluatedHome } from './types.js';

const count = (e: EvaluatedHome, importance: Check['importance'], status: Check['status']) =>
  e.checks.filter((c) => c.importance === importance && c.status === status).length;

interface Rule {
  /** Negative when a ranks above b. */
  compare: (a: EvaluatedHome, b: EvaluatedHome) => number;
  /** Why the higher home is above the other, and why the lower one is below. # stands for the other's rank. */
  above: string;
  below: string;
}

const MUSTS_MISSED: Rule = {
  compare: (a, b) => count(a, 'must', 'missed') - count(b, 'must', 'missed'),
  above: 'Misses fewer must-haves than #',
  below: 'Misses more must-haves than #',
};
const RULES: Rule[] = [
  { compare: (a, b) => count(b, 'must', 'met') - count(a, 'must', 'met'), above: 'More must-haves confirmed than #', below: 'Fewer must-haves confirmed than #' },
  { compare: (a, b) => count(b, 'nice', 'met') - count(a, 'nice', 'met'), above: 'More preferences confirmed than #', below: 'Fewer preferences confirmed than #' },
  { compare: (a, b) => count(a, 'nice', 'missed') - count(b, 'nice', 'missed'), above: 'Misses fewer preferences than #', below: 'Misses more preferences than #' },
  // Claims only break ties.
  { compare: (a, b) => count(b, 'must', 'claimed') - count(a, 'must', 'claimed'), above: 'Its listing claims more must-haves than #', below: 'Its listing claims fewer must-haves than #' },
  { compare: (a, b) => count(b, 'nice', 'claimed') - count(a, 'nice', 'claimed'), above: 'Its listing claims more preferences than #', below: 'Its listing claims fewer preferences than #' },
  { compare: (a, b) => Number(a.home.price === null) - Number(b.home.price === null), above: 'Equal fit, but the price is known, unlike #', below: 'Equal fit, but the price is unknown, unlike #' },
  { compare: (a, b) => (a.home.price ?? 0) - (b.home.price ?? 0), above: 'Equal fit and a lower price than #', below: 'Equal fit, but a higher price than #' },
];

const STATUS_ORDER: Check['status'][] = ['met', 'claimed', 'unknown', 'missed'];

/** Ranks by one need: whether it's met, then how well, for needs with a size. */
const byNeed = (need: number, label: string): Rule => ({
  compare: (a, b) => {
    const [x, y] = [a.checks[need]!, b.checks[need]!];
    const status = STATUS_ORDER.indexOf(x.status) - STATUS_ORDER.indexOf(y.status);
    if (status || x.value === y.value) return status;
    // No size means nothing was found in range, which is worse than any size.
    return (x.value ?? Infinity) - (y.value ?? Infinity);
  },
  above: `Better on “${label}” than #`,
  below: `Behind # on “${label}”`,
});

/** A need the user cares about most comes before everything except missed must-haves. */
const rulesFor = (homes: EvaluatedHome[], need: number | null): Rule[] =>
  need === null || !homes[0]?.checks[need] ? [MUSTS_MISSED, ...RULES] : [MUSTS_MISSED, byNeed(need, homes[0].checks[need].label), ...RULES];

const compareBy = (rules: Rule[]) => (a: EvaluatedHome, b: EvaluatedHome) => {
  for (const { compare } of rules) {
    const order = compare(a, b);
    if (order) return order;
  }
  return a.home.id.localeCompare(b.home.id);
};

export const compareHomes = compareBy([MUSTS_MISSED, ...RULES]);

/** Sorts, numbers and explains. The same order is used in the cards, the text and every follow-up. */
export function rank(homes: EvaluatedHome[], need: number | null = null): EvaluatedHome[] {
  const rules = rulesFor(homes, need);
  const sorted = [...homes].sort(compareBy(rules));
  return sorted.map((entry, i) => {
    const other = i === 0 ? sorted[1] : sorted[i - 1];
    if (!other) return { ...entry, rank: 1, why: undefined };
    const rule = rules.find((r) => r.compare(entry, other) !== 0);
    const rival = `#${i === 0 ? 2 : i}`;
    return { ...entry, rank: i + 1, why: rule ? (i === 0 ? rule.above : rule.below).replace(/#(?= on “|$)/, rival) : `Equal fit and price to ${rival}` };
  });
}

/** Needs worth ranking by: the homes differ, and at least one was really checked. Listing claims alone aren't enough. */
export function decidingNeeds(homes: EvaluatedHome[]): number[] {
  const [first] = homes;
  if (!first) return [];
  return first.checks.flatMap((c, i) => {
    const column = homes.map((e) => e.checks[i]!);
    const checked = column.some((k) => k.status === 'met' || k.status === 'missed');
    return checked && column.some((k) => k.status !== c.status || k.value !== c.value) ? [i] : [];
  });
}
