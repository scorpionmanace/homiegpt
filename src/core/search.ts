import { evaluate } from './criteria.js';
import type { Check, Criterion, EvaluatedHome, Home, Services } from './types.js';

/** Flood and fire zones need one request per home, so they run on at most this many. */
export const ZONE_CHECK_LIMIT = 50;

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

/** Fewest must-haves missed, then most confirmed, then nice-to-haves, then price. Claims only break ties. */
export function compareHomes(a: EvaluatedHome, b: EvaluatedHome): number {
  return (
    count(a.checks, 'must', 'missed') - count(b.checks, 'must', 'missed') ||
    count(b.checks, 'must', 'met') - count(a.checks, 'must', 'met') ||
    count(b.checks, 'nice', 'met') - count(a.checks, 'nice', 'met') ||
    count(a.checks, 'nice', 'missed') - count(b.checks, 'nice', 'missed') ||
    count(b.checks, 'must', 'claimed') - count(a.checks, 'must', 'claimed') ||
    count(b.checks, 'nice', 'claimed') - count(a.checks, 'nice', 'claimed') ||
    (a.home.price ?? Infinity) - (b.home.price ?? Infinity) ||
    a.home.id.localeCompare(b.home.id)
  );
}

/** Cheapest first. Homes that miss a must-have drop out before the next stage costs anything. */
const STAGES: Criterion['kind'][][] = [['listing_field', 'feature', 'unverifiable'], ['near_place'], ['commute'], ['flood_zone', 'fire_zone']];

interface Candidate {
  home: Home;
  /** By position in the criteria list. Stages a home never reached stay empty. */
  checks: (Check | undefined)[];
}
const settle = ({ home, checks }: Candidate): EvaluatedHome => ({ home, checks: checks.filter((c) => c !== undefined) });

function exclusionsFrom(excluded: Candidate[], criteria: Criterion[]): Exclusion[] {
  const misses = (c: Candidate) => c.checks.filter((k) => k?.importance === 'must' && k.status === 'missed').length;
  return criteria
    .flatMap((criterion, i) => {
      if (criterion.importance !== 'must') return [];
      const missing = excluded.filter((c) => c.checks[i]?.status === 'missed');
      return [{ label: criterion.label, missed_by: missing.length, only_reason_for: missing.filter((c) => misses(c) === 1).length }];
    })
    .filter((x) => x.missed_by > 0)
    .sort((a, b) => b.only_reason_for - a.only_reason_for || b.missed_by - a.missed_by);
}

export async function rankHomes(homes: Home[], criteria: Criterion[], services: Services): Promise<RankedResult> {
  const notes: string[] = [];
  const excluded: Candidate[] = [];
  let alive: Candidate[] = homes.map((home) => ({ home, checks: criteria.map(() => undefined) }));

  for (const kinds of STAGES) {
    const columns = criteria.flatMap((c, i) => (kinds.includes(c.kind) ? [i] : []));
    if (columns.length === 0 || alive.length === 0) continue;
    alive.sort((a, b) => compareHomes(settle(a), settle(b)));

    const isZones = kinds[0] === 'flood_zone';
    const checked = isZones ? alive.slice(0, ZONE_CHECK_LIMIT) : alive;
    const results = await evaluate(checked.map((c) => c.home), columns.map((i) => criteria[i]!), services);
    results.forEach((r, row) => columns.forEach((i, col) => (checked[row]!.checks[i] = r.checks[col])));

    // Homes past the limit stay in the results, marked as not checked.
    for (const c of alive.slice(checked.length)) {
      for (const i of columns) {
        const { label, importance, kind } = criteria[i]!;
        c.checks[i] = { label, importance, status: 'unknown', evidence: `Not checked: only the best ${ZONE_CHECK_LIMIT} homes were`, source: services[kind === 'fire_zone' ? 'fire' : 'flood'].source };
      }
    }
    if (checked.length < alive.length) {
      notes.push(`Checked hazard zones for the best ${ZONE_CHECK_LIMIT} of ${alive.length} homes. Narrow the search to cover the rest.`);
    }
    excluded.push(...alive.filter((c) => missesAMust(settle(c))));
    alive = alive.filter((c) => !missesAMust(settle(c)));
  }

  return {
    ranked: alive.map(settle).sort(compareHomes),
    considered: homes.length,
    exclusions: exclusionsFrom(excluded, criteria),
    notes,
  };
}
