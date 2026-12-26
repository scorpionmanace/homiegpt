import { evaluate, isCheap } from './criteria.js';
import type { Check, Criterion, EvaluatedHome, Home, Services } from './types.js';

/** Network-backed checks run on at most this many homes per search. */
export const DEEP_CHECK_LIMIT = 50;

export interface Exclusion {
  label: string;
  /** Homes that miss this must-have. */
  missed_by: number;
  /** Homes that miss this must-have and no other we checked. */
  only_reason_for: number;
}

export interface RankedResult {
  ranked: EvaluatedHome[];
  considered: number;
  exclusions: Exclusion[];
  notes: string[];
}

const count = (checks: Check[], importance: Check['importance'], status: Check['status']) =>
  checks.filter((c) => c.importance === importance && c.status === status).length;

const missesAMust = (e: EvaluatedHome) => count(e.checks, 'must', 'missed') > 0;

/** Confirmed must-haves first, then nice-to-haves met, then fewest misses, then price. */
export function compareHomes(a: EvaluatedHome, b: EvaluatedHome): number {
  return (
    count(b.checks, 'must', 'met') - count(a.checks, 'must', 'met') ||
    count(b.checks, 'nice', 'met') - count(a.checks, 'nice', 'met') ||
    count(a.checks, 'nice', 'missed') - count(b.checks, 'nice', 'missed') ||
    (a.home.price ?? Infinity) - (b.home.price ?? Infinity) ||
    a.home.id.localeCompare(b.home.id)
  );
}

function exclusionsFrom(evaluated: EvaluatedHome[], criteria: Criterion[]): Exclusion[] {
  return criteria
    .filter((c) => c.importance === 'must')
    .map((c) => {
      const missing = evaluated.filter((e) => e.checks.some((k) => k.label === c.label && k.status === 'missed'));
      return {
        label: c.label,
        missed_by: missing.length,
        only_reason_for: missing.filter((e) => count(e.checks, 'must', 'missed') === 1).length,
      };
    })
    .filter((x) => x.missed_by > 0)
    .sort((a, b) => b.only_reason_for - a.only_reason_for || b.missed_by - a.missed_by);
}

export async function rankHomes(homes: Home[], criteria: Criterion[], services: Services): Promise<RankedResult> {
  const notes: string[] = [];
  const cheap = criteria.filter(isCheap);
  const deep = criteria.filter((c) => !isCheap(c));

  const firstPass = await evaluate(homes, cheap, services);
  const excludedEarly = firstPass.filter(missesAMust);
  let survivors = firstPass.filter((e) => !missesAMust(e)).sort(compareHomes);

  if (deep.length > 0 && survivors.length > DEEP_CHECK_LIMIT) {
    notes.push(
      `Checked places, commute and flood risk for the best ${DEEP_CHECK_LIMIT} of ${survivors.length} homes that passed the listing facts. Narrow the search to cover the rest.`,
    );
    survivors = survivors.slice(0, DEEP_CHECK_LIMIT);
  }

  const evaluated = await evaluate(survivors.map((s) => s.home), criteria, services);
  const ranked = evaluated.filter((e) => !missesAMust(e)).sort(compareHomes);
  return {
    ranked,
    considered: homes.length,
    exclusions: exclusionsFrom([...excludedEarly, ...evaluated.filter(missesAMust)], criteria),
    notes,
  };
}
