import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';

const $ = (id: string) => document.getElementById(id)!;

const common = [
  { label: 'Near groceries', kind: 'near_place', category: 'supermarket', max_miles: 0.8, importance: 'nice' },
  { label: 'No flood risk', kind: 'flood_zone', importance: 'nice' },
  { label: 'Low fire hazard', kind: 'fire_zone', importance: 'nice' },
  { label: 'Lots of natural light', kind: 'unverifiable', importance: 'nice', question: 'Which way do the main rooms face?' },
];
const prompts: Record<string, Record<string, unknown>> = {
  'Buy in San Jose': {
    city: 'San Jose', state: 'CA', listing_type: 'sale',
    criteria: [
      { label: 'Under $1.6M', kind: 'listing_field', field: 'price', max: 1_600_000, importance: 'must' },
      { label: '3+ bedrooms', kind: 'listing_field', field: 'bedrooms', min: 3, importance: 'must' },
      { label: '35 minutes to Palo Alto', kind: 'commute', to_address: 'Palo Alto, CA', max_minutes: 35, importance: 'must' },
      ...common,
    ],
  },
  'Rent in Austin': {
    city: 'Austin', state: 'TX', listing_type: 'rent',
    criteria: [{ label: 'Under $2,500', kind: 'listing_field', field: 'price', max: 2500, importance: 'must' }, { label: 'Garage', kind: 'feature', feature: 'garage', importance: 'nice' }, ...common],
  },
  'Nothing fits': {
    city: 'Chicago', state: 'IL', listing_type: 'sale',
    criteria: [{ label: 'Under $1,000', kind: 'listing_field', field: 'price', max: 1000, importance: 'must' }],
  },
};

/** Homes as an assistant would pass them on after finding them elsewhere. */
prompts['Check homes I found'] = {
  homes: [
    { address: '303 Sample St, San Jose, CA', price: 900_000, bedrooms: 3, listing_type: 'sale', url: 'https://example.com/303', listing_quotes: [{ label: 'Lots of natural light', quote: 'oversized windows in every room' }] },
    { address: '114 Demo Ct, San Jose, CA', price: 1_700_000, bedrooms: 3, listing_type: 'sale' },
    { address: '1 Missing Rd, San Jose, CA', price: 800_000, bedrooms: 3 },
  ],
  criteria: prompts['Buy in San Jose']!.criteria,
};

/** Vague needs, where nothing can be confirmed. */
prompts['Only unknowns'] = {
  homes: [
    { address: '303 Sample St, San Jose, CA', price: 900_000, bedrooms: 3, listing_type: 'sale', url: 'https://example.com/303', listing_quotes: [{ label: 'Quiet', quote: 'on a peaceful cul-de-sac' }] },
    { address: '114 Demo Ct, San Jose, CA', price: 1_100_000, bedrooms: 3, listing_type: 'sale' },
  ],
  criteria: [
    { label: 'Quiet', kind: 'unverifiable', importance: 'nice', question: 'Is there road noise in the evening?' },
    { label: 'Big kitchen', kind: 'unverifiable', importance: 'nice', question: 'How large is the kitchen?' },
  ],
};

/** An assistant that compares before the user has seen the cards. */
prompts['Compare at once'] = prompts['Check homes I found']!;

const client = new Client({ name: 'homiegpt-preview', version: '1.0.0' });
let bridge: AppBridge | null = null;

async function run(name: string) {
  $('status').textContent = 'Searching…';
  const checking = 'homes' in prompts[name]!;
  const search = await client.callTool({ name: checking ? 'check_homes' : 'search_homes', arguments: prompts[name]! });
  $('text').textContent = search.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n');
  const id = (search.structuredContent as { search_id?: string } | undefined)?.search_id;
  if (!id) return void ($('status').textContent = 'The search failed.');
  const args: Record<string, unknown> = { search_id: id };
  const comparing = name === 'Compare at once';
  if (comparing) args.home_ids = (search.structuredContent as { homes: { home: { id: string } }[] }).homes.map((e) => e.home.id);
  const result = comparing
    ? await client.callTool({ name: 'compare_homes', arguments: args })
    : checking ? search : await client.callTool({ name: 'show_homes', arguments: args });

  const { contents } = await client.readResource({ uri: 'ui://homiegpt/homes.html' });
  const html = (contents[0] as { text: string }).text;
  await bridge?.close();
  const iframe = document.createElement('iframe');
  iframe.title = 'Homes';
  iframe.setAttribute('sandbox', 'allow-scripts');
  $('frame').replaceChildren(iframe);

  const next = new AppBridge(client, { name: 'homiegpt-preview', version: '1.0.0' }, { openLinks: {}, serverTools: {}, updateModelContext: { text: {} }, message: { text: {} } });
  bridge = next;
  next.onupdatemodelcontext = async ({ content }) => {
    $('context').textContent = (content ?? []).map((c) => (c.type === 'text' ? c.text : '')).join('\n');
    return {};
  };
  next.onmessage = async ({ content }) => {
    $('context').textContent = `Sent to the chat: ${content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')}`;
    return {};
  };
  next.onopenlink = async ({ url }) => {
    if (/^https?:/.test(url)) window.open(url, '_blank', 'noopener');
    return {};
  };
  next.addEventListener('sizechange', ({ height }) => {
    if (height) iframe.style.height = `${Math.min(height, 1200)}px`;
  });
  next.oninitialized = () => {
    void next.sendToolInput({ arguments: args });
    void next.sendToolResult(result as Parameters<AppBridge['sendToolResult']>[0]);
    $('status').textContent = `Showing: ${name}`;
  };
  await next.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
  iframe.srcdoc = html;
}

await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', location.origin)));
for (const name of Object.keys(prompts)) {
  const button = document.createElement('button');
  button.textContent = name;
  button.onclick = () => void run(name);
  $('prompts').append(button);
}
$('status').textContent = 'Connected. Pick a search.';
