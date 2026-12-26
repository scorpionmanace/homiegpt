import { createHash } from 'node:crypto';
import { z } from 'zod';
import { evaluate } from '../core/criteria.js';
import { asksAboutResidents, FAIR_HOUSING_MESSAGE } from '../core/fair-housing.js';
import { rankHomes, type RankedResult } from '../core/search.js';
import { exclusionText, homeFacts, homeText, questionsFor, score } from '../core/text.js';
import { criterionSchema, LISTING_TYPES, PROPERTY_TYPES, type Criterion, type EvaluatedHome, type Home, type Services } from '../core/types.js';
import { describeArea, UserFacingError, type ListingProvider } from '../providers/listings.js';
import { HOUR, type FileStore } from '../providers/store.js';

const criteria = z
  .array(criterionSchema)
  .max(12)
  .describe('Every need the user mentioned, one entry each. Include the ones that can\'t be checked, as unverifiable.');

export const searchInput = z.object({
  city: z.string().min(2).max(80).optional().describe('US city. Give city and state, or zip'),
  state: z.string().length(2).optional().describe('Two-letter state code, for example CA'),
  zip: z.string().regex(/^\d{5}$/).optional().describe('Five-digit ZIP code. More complete than a large city'),
  listing_type: z.enum(LISTING_TYPES).describe('sale or rent'),
  criteria,
  limit: z.number().int().min(1).max(10).default(5).describe('Homes to return'),
  offset: z.number().int().min(0).max(190).default(0).describe('Skip this many homes, to see more results'),
});
export const showInput = z.object({
  search_id: z.string().describe('From search_homes'),
  home_ids: z.array(z.string()).min(1).max(10).optional().describe('Homes to show. Defaults to the best five'),
});
export const detailsInput = z.object({ search_id: z.string().describe('From search_homes'), home_id: z.string() });
export const compareInput = z.object({
  search_id: z.string().describe('From search_homes'),
  home_ids: z.array(z.string()).min(2).max(4).describe('Two to four homes from that search'),
});
export const checkInput = z.object({
  address: z.string().min(5).max(200).describe('Full US address, with city and state'),
  criteria: criteria.min(1),
  known_facts: z
    .object({
      price: z.number().positive(),
      bedrooms: z.number().min(0),
      bathrooms: z.number().min(0),
      square_feet: z.number().positive(),
      year_built: z.number().int(),
      hoa_fee: z.number().min(0),
      property_type: z.enum(PROPERTY_TYPES),
    })
    .partial()
    .optional()
    .describe('Facts the user gave or pasted. Do not guess'),
});

/** Enough for every page a search can return, without storing a whole city per search. */
const SAVED_HOMES = 200;
const SEARCH_LIFETIME = 7 * 24 * HOUR;

interface SavedSearch extends Pick<RankedResult, 'ranked' | 'notes'> {
  id: string;
  total_matches: number;
  title: string;
  sample: boolean;
}

export interface Reply {
  text: string;
  data: Record<string, unknown>;
}

const SAMPLE_WARNING = 'SAMPLE DATA: these homes are invented for demonstration and are not real listings. Tell the user this.';

export class HomeService {
  constructor(
    private readonly listings: ListingProvider,
    private readonly services: Services,
    /** Holds searches only: old entries are deleted. */
    private readonly searches: FileStore,
  ) {}

  private lastPrune = 0;

  async search(raw: z.input<typeof searchInput>): Promise<Reply> {
    const input = searchInput.parse(raw);
    if (!input.zip && !(input.city && input.state)) {
      throw new UserFacingError('Give a city with its two-letter state, or a ZIP code. Ask the user where they want to live.');
    }
    this.guard(input.criteria);
    const area = await this.listings.load(input, input.listing_type);
    const result = await rankHomes(area.homes, input.criteria, this.services);
    if (area.homes.length === 0) {
      result.notes.push(`No listings came back for ${describeArea(input)}. Check the spelling, or try a ZIP code.`);
    }
    if (area.total_available > area.homes.length) {
      result.notes.push(`Searched ${area.homes.length} of ${area.total_available} homes in ${describeArea(input)}. A ZIP code search would be more complete.`);
    }
    const id = `s_${createHash('sha256')
      .update(JSON.stringify([describeArea(input).toLowerCase(), input.listing_type, input.criteria, area.fetched_at]))
      .digest('hex')
      .slice(0, 10)}`;
    const title = `Homes ${input.listing_type === 'sale' ? 'for sale' : 'to rent'} in ${describeArea(input)}`;
    const saved: SavedSearch = {
      id,
      title,
      sample: area.sample,
      total_matches: result.ranked.length,
      ranked: result.ranked.slice(0, SAVED_HOMES),
      notes: result.notes,
    };
    await this.searches.set(`search:${id}`, saved);
    if (Date.now() - this.lastPrune > HOUR) {
      this.lastPrune = Date.now();
      void this.searches.prune(SEARCH_LIFETIME).catch(() => undefined);
    }

    const page = result.ranked.slice(input.offset, input.offset + input.limit);
    const advice = result.ranked.length < 3 ? exclusionText(result.exclusions) : null;
    const range = page.length ? `, showing ${input.offset + 1} to ${input.offset + page.length}` : '';
    return {
      text: join(
        area.sample && SAMPLE_WARNING,
        `${title}: ${result.ranked.length} of ${result.considered} homes fit${range}. search_id: ${id}`,
        ...result.notes,
        advice,
        ...page.map((e, i) => homeText(e, input.offset + i + 1)),
        page.length > 0 && 'Call show_homes with this search_id to display these homes.',
      ),
      data: {
        search_id: id,
        title,
        sample: area.sample,
        total_matches: result.ranked.length,
        considered: result.considered,
        homes: page,
        exclusions: result.exclusions,
        notes: result.notes,
      },
    };
  }

  async show(input: z.infer<typeof showInput>): Promise<Reply> {
    const saved = await this.saved(input.search_id);
    const homes = input.home_ids ? this.pick(saved, input.home_ids) : saved.ranked.slice(0, 5);
    return {
      text: join(
        saved.sample && SAMPLE_WARNING,
        `${saved.title}: ${homes.length} of ${saved.total_matches} matches.`,
        ...homes.map((e, i) => homeText(e, i + 1)),
      ),
      data: { view: 'results', search_id: saved.id, title: saved.title, sample: saved.sample, total_matches: saved.total_matches, homes, notes: saved.notes },
    };
  }

  async compare(input: z.infer<typeof compareInput>): Promise<Reply> {
    const saved = await this.saved(input.search_id);
    const homes = this.pick(saved, input.home_ids);
    const labels = homes[0]!.checks.map((c) => c.label);
    return {
      text: join(
        saved.sample && SAMPLE_WARNING,
        `Comparing ${homes.length} homes`,
        homes.map((e, i) => `${i + 1}. ${e.home.address}: ${homeFacts(e.home)}. ${score(e.checks)}`).join('\n'),
        labels
          .map((label, row) => [label, ...homes.map((e, i) => `- Home ${i + 1}: ${e.checks[row]!.status}, ${e.checks[row]!.evidence}`)].join('\n'))
          .join('\n'),
      ),
      data: { view: 'comparison', search_id: saved.id, title: saved.title, sample: saved.sample, total_matches: saved.total_matches, homes, notes: [] },
    };
  }

  async details(input: z.infer<typeof detailsInput>): Promise<Reply> {
    const saved = await this.saved(input.search_id);
    const [entry] = this.pick(saved, [input.home_id]);
    return {
      text: join(saved.sample && SAMPLE_WARNING, homeText(entry!), extraFacts(entry!.home), questionText(entry!)),
      data: { ...entry!, sample: saved.sample, questions: questionsFor(entry!.checks) },
    };
  }

  async check(input: z.infer<typeof checkInput>): Promise<Reply> {
    this.guard(input.criteria);
    const found = await this.services.geocoder.locate(input.address).catch(() => {
      throw new UserFacingError("The address lookup service didn't respond. Try again in a minute.");
    });
    // A city or street is not a home, so judging its centre would be made-up evidence.
    const spot = found?.precision === 'address' ? found : null;
    // A failed or exhausted record lookup only costs detail, so carry on without it.
    const record = await this.listings.record(input.address).catch(() => null);
    if (!spot && !record) {
      throw new UserFacingError(
        this.onSampleData
          ? 'This server is running on sample data, so it can only check the sample addresses returned by search_homes.'
          : `Couldn't find "${input.address}". Ask the user for the full street address with city and state.`,
      );
    }
    const base: Home = record ?? {
      id: `address-${createHash('sha256').update(input.address.toLowerCase()).digest('hex').slice(0, 10)}`,
      address: spot!.matched,
      city: spot!.city,
      state: spot!.state,
      zip: spot!.zip,
      lat: spot!.lat,
      lng: spot!.lng,
      listing_type: null,
      price: null,
      property_type: null,
      bedrooms: null,
      bathrooms: null,
      square_feet: null,
      lot_square_feet: null,
      year_built: null,
      hoa_fee: null,
      days_on_market: null,
      features: {},
      agent: null,
      last_seen: null,
      source: 'Address only',
    };
    const given = input.known_facts ?? {};
    const home: Home = { ...base, ...given };
    const [entry] = await evaluate([home], input.criteria, this.services);
    // Credit the user, not our data, for facts they supplied.
    entry!.checks = entry!.checks.map((c, i) => {
      const field = input.criteria[i]!.kind === 'listing_field' ? input.criteria[i]!.field! : null;
      return field && field in given ? { ...c, source: 'Provided by the user' } : c;
    });
    const sample = this.onSampleData;
    return {
      text: join(sample && SAMPLE_WARNING, 'Availability is not confirmed: this home may not be on the market.', homeText(entry!), questionText(entry!)),
      data: { ...entry!, sample, availability_confirmed: false, questions: questionsFor(entry!.checks) },
    };
  }

  private get onSampleData() {
    return this.services.places.source.startsWith('Sample');
  }

  private guard(list: Criterion[]) {
    if (list.some((c) => asksAboutResidents(`${c.label} ${c.question ?? ''}`))) throw new UserFacingError(FAIR_HOUSING_MESSAGE);
  }

  private async saved(id: string): Promise<SavedSearch> {
    const saved = await this.searches.get<SavedSearch>(`search:${id}`, SEARCH_LIFETIME);
    if (!saved) throw new UserFacingError('That search has expired or the search_id is wrong. Call search_homes again.');
    return saved;
  }

  private pick(saved: SavedSearch, ids: string[]): EvaluatedHome[] {
    const unique = [...new Set(ids)];
    const found = unique.map((id) => saved.ranked.find((e) => e.home.id === id));
    const missing = unique.filter((_, i) => !found[i]);
    if (missing.length) throw new UserFacingError(`These home ids aren't in that search: ${missing.join(', ')}. Use ids returned by search_homes.`);
    return found as EvaluatedHome[];
  }
}

const join = (...parts: (string | null | false)[]) => parts.filter(Boolean).join('\n\n');

function extraFacts(home: Home): string {
  const lines = [
    home.year_built !== null && `Built in ${home.year_built}`,
    home.lot_square_feet !== null && `Lot: ${home.lot_square_feet.toLocaleString('en-US')} sq ft`,
    home.hoa_fee !== null && `HOA fee: $${home.hoa_fee} a month`,
    home.days_on_market !== null && `${home.days_on_market} days on market`,
    home.last_seen && `Last seen on the market: ${home.last_seen.slice(0, 10)}`,
    home.agent && `Listed by ${[home.agent.name, home.agent.office, home.agent.phone].filter(Boolean).join(', ')}`,
    `Source: ${home.source}`,
  ];
  return lines.filter(Boolean).join('\n');
}

function questionText(entry: EvaluatedHome): string | null {
  const questions = questionsFor(entry.checks);
  return questions.length ? `Questions to ask:\n${questions.map((q) => `- ${q}`).join('\n')}` : null;
}
