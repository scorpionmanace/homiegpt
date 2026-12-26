import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';

const $ = (id: string) => document.getElementById(id)!;
const server = new URLSearchParams(location.search).get('server') ?? `${location.origin}/mcp`;

const common = [
  { label: 'Near groceries', kind: 'near_place', category: 'supermarket', max_miles: 0.8, importance: 'nice' },
  { label: 'No flood risk', kind: 'flood_zone', importance: 'nice' },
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

const client = new Client({ name: 'homiegpt-preview', version: '1.0.0' });
let bridge: AppBridge | null = null;

async function run(name: string) {
  $('status').textContent = 'Searching…';
  const search = await client.callTool({ name: 'search_homes', arguments: prompts[name]! });
  $('text').textContent = search.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n');
  const id = (search.structuredContent as { search_id?: string } | undefined)?.search_id;
  if (!id) return void ($('status').textContent = 'The search failed.');
  const args = { search_id: id };
  const result = await client.callTool({ name: 'show_homes', arguments: args });

  const { contents } = await client.readResource({ uri: 'ui://homiegpt/homes.html' });
  const html = (contents[0] as { text: string }).text;
  await bridge?.close();
  const iframe = document.createElement('iframe');
  iframe.title = 'Homes';
  iframe.setAttribute('sandbox', 'allow-scripts');
  $('frame').replaceChildren(iframe);

  const next = new AppBridge(client, { name: 'homiegpt-preview', version: '1.0.0' }, { openLinks: {}, serverTools: {}, updateModelContext: { text: {} } });
  bridge = next;
  next.onupdatemodelcontext = async ({ content }) => {
    $('context').textContent = (content ?? []).map((c) => (c.type === 'text' ? c.text : '')).join('\n');
    return {};
  };
  next.onopenlink = async ({ url }) => {
    window.open(url, '_blank', 'noopener');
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

await client.connect(new StreamableHTTPClientTransport(new URL(server)));
for (const name of Object.keys(prompts)) {
  const button = document.createElement('button');
  button.textContent = name;
  button.onclick = () => void run(name);
  $('prompts').append(button);
}
$('status').textContent = 'Connected. Pick a search.';
