import { describe, expect, it } from 'vitest';
import { asStated } from '../../src/core/stated.js';
import type { Criterion } from '../../src/core/types.js';

const sent = (label: string, more: Partial<Criterion> = {}): Criterion => ({ label, kind: 'commute', to_address: '2795 Augustine Dr', max_minutes: 5, importance: 'must', ...more });

describe('asStated', () => {
  it.each([
    ['Within 1.5 miles of Amazon', 1.5],
    ['1.5 miles away from Amazon', 1.5],
    ['2-mile radius of work', 2],
    ['.5 mi from the station', 0.5],
    ['Within 1-2 miles of work', 2],
    ['Within 1/2 mile of the station', 0.5],
    ['Within 1 1/2 miles of work', 1.5],
    ['Half a mile from work', 0.5],
    ['A quarter of a mile from work', 0.25],
    ['A mile from work', 1],
    ['No more than 2 miles from work', 2],
    ['Not over 2 miles from work', 2],
  ])('checks miles for "%s", whatever the assistant sent', (label, max_miles) => {
    const wanted = { label, kind: 'distance', to_address: '2795 Augustine Dr', max_miles, importance: 'must' };
    expect(asStated(sent(label))).toEqual(wanted);
    expect(asStated(sent(label, { kind: 'unverifiable' }))).toEqual(wanted);
    expect(asStated(sent(label, { kind: 'distance', max_miles: 9 }))).toEqual({ ...wanted });
  });

  // Every distance check means "within", so checking these would pass exactly the wrong homes.
  it.each(['At least 5 miles from the airport', 'More than a mile from the freeway', 'Over 2 miles from the plant', 'No closer than 3 miles to the dump', 'Far from the airport'])('never checks "%s" as if it meant near', (label) => {
    for (const kind of ['commute', 'distance', 'near_place'] as const) {
      expect(asStated(sent(label, { kind, max_miles: 5 }))).toMatchObject({ label, kind: 'unverifiable', importance: 'must', question: expect.stringContaining(label) });
    }
    const honest = sent(label, { kind: 'unverifiable' });
    expect(asStated(honest)).toBe(honest);
  });

  it.each([
    sent('35 minutes to Palo Alto'),
    sent('30 min or 20 miles to work'),
    sent('Close to work'),
    sent('Not too far from work'),
    sent('Within 500 miles'),
    sent('Close to 7 Mile Rd'),
    sent('One and a half miles from work'),
    sent('Three quarters of a mile from work'),
    sent('2 miles from work and 5 miles from school'),
    sent('1 mile from a lake', { kind: 'unverifiable', to_address: undefined }),
    sent('Shop within 1 mile', { kind: 'near_place', category: 'supermarket', max_miles: 1 }),
    sent('Under $2M', { kind: 'listing_field', field: 'price', max: 2e6 }),
  ])('leaves alone what it can\'t be sure of: $label', (c) => expect(asStated(c)).toBe(c));
});
