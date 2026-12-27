import { formatField } from './criteria.js';
import type { Exclusion } from './search.js';
import type { Check, EvaluatedHome, Home } from './types.js';

const MARK = { met: '[met]', missed: '[missed]', claimed: '[listing claims]', unknown: '[unknown]' } as const;

export function homeFacts(home: Home): string {
  const price = home.price === null ? 'Price unknown' : formatField('price', home.price) + (home.listing_type === 'rent' ? ' a month' : '');
  const parts = [price];
  if (home.bedrooms !== null) parts.push(formatField('bedrooms', home.bedrooms));
  if (home.bathrooms !== null) parts.push(formatField('bathrooms', home.bathrooms));
  if (home.square_feet !== null) parts.push(formatField('square_feet', home.square_feet));
  if (home.property_type) parts.push(home.property_type);
  return parts.join(' · ');
}

export function score(checks: Check[]): string {
  if (checks.length === 0) return 'No criteria given';
  const met = checks.filter((c) => c.status === 'met').length;
  const claimed = checks.filter((c) => c.status === 'claimed').length;
  const unknown = checks.filter((c) => c.status === 'unknown').length;
  return [`Meets ${met} of ${checks.length}`, claimed && `${claimed} claimed by the listing`, unknown && `${unknown} unknown`].filter(Boolean).join(', ');
}

export const checkLine = (c: Check) =>
  `${MARK[c.status]} ${c.label} (${c.importance === 'must' ? 'must-have' : 'nice-to-have'}): ${c.evidence}`;

export function homeText({ home, checks, rank, why }: EvaluatedHome): string {
  const head = `#${rank} ${home.address} (id: ${home.id})${home.url ? ` ${home.url}` : ''}`;
  return [head, homeFacts(home), score(checks), why && `Why this rank: ${why}`, ...checks.map((c) => `- ${checkLine(c)}`)].filter(Boolean).join('\n');
}

export function exclusionText(exclusions: Exclusion[]): string | null {
  const top = exclusions[0];
  if (!top) return null;
  const back =
    top.only_reason_for > 0
      ? ` Relaxing it could bring back up to ${top.only_reason_for}.`
      : ' No single change brings homes back; more than one must-have is missed.';
  return `The must-have excluding the most homes is "${top.label}" (${top.missed_by} homes miss it).${back}`;
}

/** Questions worth asking the agent: one for each thing we couldn't confirm. */
export function questionsFor(checks: Check[]): string[] {
  return checks
    .filter((c) => c.status === 'unknown' || c.status === 'claimed')
    .map((c) => c.question ?? `Can you confirm this: ${c.label}?`);
}
