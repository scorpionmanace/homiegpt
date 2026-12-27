import { describe, expect, it } from 'vitest';
import { asksAboutResidents } from '../../src/core/fair-housing.js';
import { boxAround, milesBetween, nearest } from '../../src/core/geo.js';
import { exclusionText, homeFacts, homeText, questionsFor, score } from '../../src/core/text.js';
import type { Check } from '../../src/core/types.js';
import { home } from '../helpers.js';

const check = (o: Partial<Check> = {}): Check => ({ label: 'Light', importance: 'nice', status: 'unknown', evidence: 'e', source: 's', ...o });

describe('geo', () => {
  it('measures a known distance', () => {
    // San Jose to Palo Alto city centres, about 15.6 miles.
    const d = milesBetween({ lat: 37.3382, lng: -121.8863 }, { lat: 37.4419, lng: -122.143 });
    expect(d).toBeGreaterThan(15);
    expect(d).toBeLessThan(17);
  });
  it('pads a box by at least the distance asked for', () => {
    const p = { lat: 40, lng: -100 };
    const b = boxAround([p], 5);
    expect(milesBetween(p, { lat: b.north, lng: p.lng })).toBeCloseTo(5, 0);
    expect(milesBetween(p, { lat: p.lat, lng: b.east })).toBeCloseTo(5, 0);
  });
  it('has no nearest place in an empty list', () => expect(nearest({ lat: 0, lng: 0 }, [])).toBeNull());
});

describe('fair housing', () => {
  it.each(['mostly white neighborhood', 'near Asian families', 'no kids around', 'good demographics', 'people like me', 'ethnic makeup', 'avoid immigrants', 'Christian community', 'no Asians', 'mostly whites'])(
    'refuses "%s"',
    (t) => expect(asksAboutResidents(t)).toBe(true),
  );
  it.each(['white kitchen', 'black cabinets', 'room for my kids', 'near a mosque', 'Indian grocery store nearby', 'quiet area', 'big family room', 'Asian supermarket', 'no white walls', 'no black appliances', 'only white cabinets', 'avoid Indian Creek Road', "no children's stairs"])(
    'allows "%s"',
    (t) => expect(asksAboutResidents(t)).toBe(false),
  );
});

describe('text', () => {
  it('describes a home, skipping what is unknown', () => {
    expect(homeFacts(home())).toBe('$1,000,000 · 3 bedrooms · 2 bathrooms · 1,500 sq ft · Single Family');
    expect(homeFacts(home({ listing_type: 'rent', price: 3000, bedrooms: null, bathrooms: null, square_feet: null, property_type: null }))).toBe('$3,000 a month');
    expect(homeFacts(home({ price: null }))).toContain('Price unknown');
  });
  it('scores checks', () => {
    expect(score([])).toBe('No criteria given');
    expect(score([check({ status: 'met' }), check()])).toBe('Meets 1 of 2, 1 unknown');
    expect(score([check({ status: 'met' })])).toBe('Meets 1 of 1');
    expect(score([check({ status: 'claimed' })])).toBe('Meets 0 of 1, 1 claimed by the listing');
  });
  it('gives the full answer without UI', () => {
    const t = homeText({ home: home(), checks: [check({ status: 'met', importance: 'must' })], rank: 1, why: 'Best' });
    expect(t).toContain('#1 1 Test St');
    expect(t).toContain('Why this rank: Best');
    expect(t).toContain('[met] Light (must-have): e');
    expect(homeText({ home: home(), checks: [], rank: 2 })).toMatch(/^#2 1 Test St/);
  });
  it('explains exclusions', () => {
    expect(exclusionText([])).toBeNull();
    expect(exclusionText([{ label: 'A', missed_by: 5, only_reason_for: 2 }])).toContain('up to 2');
    expect(exclusionText([{ label: 'A', missed_by: 5, only_reason_for: 0 }])).toContain('No single change');
  });
  it('turns unknowns into questions', () => {
    const qs = questionsFor([check({ question: 'Which way does it face?' }), check({ label: 'HOA' }), check({ status: 'met' })]);
    expect(qs).toEqual(['Which way does it face?', 'Can you confirm this: HOA?']);
  });
});
