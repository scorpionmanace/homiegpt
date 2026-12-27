import type { Criterion } from './types.js';

/** "within 1.5 miles", "1-2 miles", "1 1/2 miles", "half a mile". Not "7 Mile Rd", which is a street. */
const MILES =
  /(?<![\d.,/])(?:(?:(\d+)\s+)?(\d+)\/(\d+)|(\d+(?:\.\d+)?|\.\d+)|(half|quarter|an?|one))(?:[\s-]+(?:of[\s-]+)?an?)?[\s-]*(?:miles?|mi)\b(?!\s+(?:rd|road|st|street|ave|avenue|dr|drive|ln|lane|blvd|hwy|house|creek)\b)/gi;
const WORDS: Record<string, number> = { half: 0.5, quarter: 0.25 };
/** Spelled-out amounts that would be misread, such as "one and a half miles". Rare enough to leave to the assistant. */
const TOO_WORDY = /\band an? (?:half|quarter)\b|\bquarters\b/i;
const TIME = /\b(?:min(?:ute)?s?|hours?|hrs?)\b/i;
/** The user wants to be far from something. Every distance check here means "within", so it would give the opposite answer. */
const FAR = /(?<!\b(?:no|not|n't)\s)\b(?:at least|(?:more|farther|further|greater) than|over|beyond|outside(?: of)?|no closer than)\s+(?:an?|one|half|quarter|\d|\.\d)|(?<!\bnot (?:too |very |so )?)\bfar (?:away )?from\b/i;

/** The one distance a label asks for, or null when there is none, or more than one. */
function milesIn(label: string): number | null {
  if (TOO_WORDY.test(label)) return null;
  const [only, another] = label.matchAll(MILES);
  if (!only || another) return null;
  const [, whole, top, bottom, plain, word] = only;
  const miles = top ? Number(whole ?? 0) + Number(top) / Number(bottom) : plain ? Number(plain) : (WORDS[word!.toLowerCase()] ?? 1);
  return miles > 0 && miles <= 100 ? miles : null;
}

/**
 * Makes a need match the user's own words, which the label holds. Assistants sometimes turn "within 1.5 miles of
 * work" into a drive time they made up, widen the limit, or say it can't be checked. When unsure, nothing changes.
 */
export function asStated(c: Criterion): Criterion {
  const { label, importance, kind, to_address } = c;
  if ((kind === 'distance' || kind === 'near_place' || kind === 'commute') && FAR.test(label)) {
    return { label, importance, kind: 'unverifiable', question: `How far is it? The need is: ${label}` };
  }
  if (!to_address || kind === 'near_place' || FAR.test(label) || TIME.test(label)) return c;
  if (kind !== 'distance' && kind !== 'commute' && kind !== 'unverifiable') return c;
  const miles = milesIn(label);
  return miles === null ? c : { label, importance, kind: 'distance', to_address, max_miles: miles };
}
