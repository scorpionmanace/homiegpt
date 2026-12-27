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

/** Tool results cross a trust boundary, so check the shape before drawing it. */
export function readView(value: unknown): ViewData | null {
  const v = value as Partial<ViewData> | null | undefined;
  if (!v || (v.view !== 'results' && v.view !== 'comparison')) return null;
  if (typeof v.search_id !== 'string' || !Array.isArray(v.homes)) return null;
  if (!v.homes.every((e) => e?.home && typeof e.home.id === 'string' && Array.isArray(e.checks))) return null;
  return { title: 'Homes', sample: false, total_matches: v.homes.length, notes: [], ...v } as ViewData;
}
