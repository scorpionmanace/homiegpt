import { describe, expect, it } from 'vitest';
import { decidingNeeds, rank } from '../../src/core/rank.js';
import type { Check } from '../../src/core/types.js';
import { home } from '../helpers.js';

const check = (label: string, status: Check['status'], importance: Check['importance'] = 'nice', value?: number): Check => ({ label, status, importance, value, evidence: '', source: '' });
const entry = (id: string, price: number | null, ...checks: Check[]) => ({ home: home({ id, price }), checks });
const order = (list: ReturnType<typeof rank>) => list.map((e) => [e.home.id, e.rank, e.why]);

describe('rank', () => {
  it('numbers homes and says what decided each place', () => {
    const homes = [entry('dear', 9, check('a', 'met')), entry('cheap', 5, check('a', 'met')), entry('worse', 1, check('a', 'missed')), entry('noprice', null, check('a', 'met'))];
    expect(order(rank(homes))).toEqual([
      ['cheap', 1, 'Equal fit and a lower price than #2'],
      ['dear', 2, 'Equal fit, but a higher price than #1'],
      ['noprice', 3, 'Equal fit, but the price is unknown, unlike #2'],
      ['worse', 4, 'Fewer preferences confirmed than #3'],
    ]);
  });
  it('gives the same order whatever order the homes arrive in', () => {
    const homes = [entry('b', 1), entry('a', 1), entry('c', null)];
    const expected = [['a', 1, 'Equal fit and price to #2'], ['b', 2, 'Equal fit and price to #1'], ['c', 3, 'Equal fit, but the price is unknown, unlike #2']];
    expect(order(rank(homes))).toEqual(expected);
    expect(order(rank([...homes].reverse()))).toEqual(expected);
  });
  it('puts the chosen need first, then its size', () => {
    const drive = (status: Check['status'], minutes?: number) => check('drive', status, 'nice', minutes);
    const homes = [entry('slow', 1, drive('met', 30)), entry('fast', 9, drive('met', 10)), entry('unknown', 1, drive('unknown')), entry('claimed', 9, drive('claimed'))];
    expect(rank(homes, 0).map((e) => e.home.id)).toEqual(['fast', 'slow', 'claimed', 'unknown']);
    expect(rank(homes, 0)[0]!.why).toBe('Better on “drive” than #2');
    expect(rank(homes, 0)[1]!.why).toBe('Behind #1 on “drive”');
  });
  it('puts a home with nothing nearby below one just past the limit', () => {
    const homes = [entry('nothing', 1, check('shop', 'missed')), entry('far', 9, check('shop', 'missed', 'nice', 1.1)), entry('alsoNothing', 2, check('shop', 'missed'))];
    expect(rank(homes, 0).map((e) => e.home.id)).toEqual(['far', 'nothing', 'alsoNothing']);
  });
  it('never lets a chosen need outrank a missed must-have', () => {
    const homes = [entry('missed', 1, check('m', 'missed', 'must'), check('n', 'met')), entry('ok', 9, check('m', 'met', 'must'), check('n', 'missed'))];
    expect(rank(homes, 1).map((e) => e.home.id)).toEqual(['ok', 'missed']);
  });
  it('handles one home, none, and a need that does not exist', () => {
    expect(order(rank([entry('a', 1)]))).toEqual([['a', 1, undefined]]);
    expect(rank([], 0)).toEqual([]);
    expect(rank([entry('b', 2), entry('a', 1)], 7)[0]!.home.id).toBe('a');
  });
});

it('does not offer to rank by claims alone', () => {
  expect(decidingNeeds([entry('a', 1, check('safe', 'claimed')), entry('b', 1, check('safe', 'unknown'))])).toEqual([]);
});

it('offers only the needs where homes differ', () => {
  expect(decidingNeeds([])).toEqual([]);
  const homes = [entry('a', 1, check('same', 'met'), check('size', 'met', 'nice', 1), check('status', 'met')), entry('b', 1, check('same', 'met'), check('size', 'met', 'nice', 2), check('status', 'missed'))];
  expect(decidingNeeds(homes)).toEqual([1, 2]);
});
