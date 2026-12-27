import type { EvaluatedHome } from '../core/types.js';

export interface ViewData {
  view: 'results' | 'comparison';
  search_id: string;
  title: string;
  sample: boolean;
  total_matches: number;
  homes: EvaluatedHome[];
  notes: string[];
}

const areHomes = (list: unknown): list is EvaluatedHome[] =>
  Array.isArray(list) && list.every((e: Partial<EvaluatedHome> | null) => typeof e?.home?.id === 'string' && Array.isArray(e.checks));

/** The full set behind a comparison, so the user can go back to it. */
export function allHomes(meta: unknown): EvaluatedHome[] | null {
  const list = (meta as { all_homes?: unknown } | undefined)?.all_homes;
  return areHomes(list) && list.length > 0 ? list : null;
}

/** Tool results cross a trust boundary, so check the shape before drawing it. */
export function readView(value: unknown): ViewData | null {
  const v = value as Partial<ViewData> | null | undefined;
  if (!v || (v.view !== 'results' && v.view !== 'comparison')) return null;
  if (typeof v.search_id !== 'string' || !Array.isArray(v.homes)) return null;
  if (!areHomes(v.homes)) return null;
  return { title: 'Homes', sample: false, total_matches: v.homes.length, notes: [], ...v } as ViewData;
}
