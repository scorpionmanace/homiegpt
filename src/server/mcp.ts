import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { McpServer, type CallToolResult } from '@modelcontextprotocol/server';
import { UserFacingError } from '../providers/listings.js';
import { checkInput, compareInput, detailsInput, searchInput, showInput, type HomeService, type Reply } from './service.js';

export const UI_URI = 'ui://homiegpt/homes.html';
export const VERSION = '0.1.0';

const FIND_YOURSELF = `This server has no listings of its own. When the user wants to find homes, search the web for real, current listings yourself, then call check_homes with three to six candidates, or fewer if that is all you find.`;
const FIND_HERE = `To find homes, call search_homes, then show_homes to display the results. Refine by calling search_homes again with the full, updated list of criteria. For homes found elsewhere, use check_homes.`;

export const instructions = (hasListings: boolean) => `Checks US homes against what someone needs, and shows the evidence for each need.

Start as soon as you know a place and whether they want to buy or rent. Use sensible defaults, then ask the one question that would narrow the results most.
${hasListings ? FIND_HERE : FIND_YOURSELF}
Never name or list a home before checking it here, even when none of the needs can be checked: the user still gets the listing's claims and what to ask. Don't hold results back to ask for a budget; show homes first, then ask.
Turn every need into a criterion. Keep each label to the user's own words; put anything you assumed, such as a distance, in your reply and not in the label.
Use importance "must" only for limits the user stated firmly, such as a budget. Preferences like "near" or "lots of" are "nice".
When a need can't be checked, use kind "unverifiable"; never drop it silently. If the listing speaks to it, copy the phrase into listing_quotes.
Sites often disagree or lag behind. Open the listing page and take its price, beds and baths from there, not from a search snippet; if sources differ, say so. If a listing contradicts itself on a fact, such as 3 bathrooms in one place and 2.5 in another, leave that fact out so it shows as unknown, and tell the user.
A listing's claim is not a fact. Say "the listing says", never that it is confirmed. Report "unknown" as unknown, and never invent facts about a home.
Show homes once per request. After check_homes or show_homes, stop calling tools and reply; compare only when the user asks.
Where cards are displayed, let them show the details and don't repeat the homes as a list, table or map. In your reply, name the best fit, the main trade-off, and what still needs checking. If every home misses a must-have, say that first and name no best fit. If nothing could be confirmed, say so, name no best fit, and make your one question about something that can be: budget, bedrooms, commute, distance to an address, places nearby, flood or fire zones.
The server ranks the homes. Keep its order and numbers, so your reply matches the cards. The user can re-rank the cards by the need that matters most; when they do, follow the new order.
Never search or rank by who lives in an area. Offer objective needs instead.`;

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

/** Turns expected problems into advice the assistant can act on, and hides everything else. */
async function reply(work: Promise<Reply>): Promise<CallToolResult> {
  try {
    const { text, data, meta } = await work;
    return { content: [{ type: 'text', text }], structuredContent: data, ...(meta && { _meta: meta }) };
  } catch (error) {
    if (!(error instanceof UserFacingError)) console.error(error);
    const text = error instanceof UserFacingError ? error.message : 'Something went wrong on the server. Try again.';
    return { content: [{ type: 'text', text }], isError: true };
  }
}

/** Without a listing source, the assistant finds homes and the server only checks them. */
export function createServer(
  service: HomeService,
  uiHtml: string,
  hasListings = true,
  /** Asked before any work that reaches the map or listing services. Returns 0 to go ahead, or seconds to wait. */
  admit: () => number = () => 0,
): McpServer {
  const limited = (work: () => Promise<Reply>) => {
    const wait = admit();
    if (wait === 0) return reply(work());
    const text = `Too many homes are being checked right now. Tell the user, and try again in ${wait} seconds. Don't present unchecked homes in the meantime.`;
    return { content: [{ type: 'text' as const, text }], isError: true };
  };
  const server = new McpServer({ name: 'homiegpt', title: 'Homie', version: VERSION }, { instructions: instructions(hasListings) });
  const ui = { ui: { resourceUri: UI_URI } };

  if (hasListings) {
    server.registerTool(
      'search_homes',
      {
        title: 'Search homes',
        description:
          "Find US homes for sale or rent and rank them against the user's needs. Returns each need as met, missed or unknown, with evidence. Also use it to refine: send the full updated criteria.",
        inputSchema: searchInput,
        annotations: readOnly,
      },
      (args) => limited(() => service.search(args)),
    );
    registerAppTool(
      server,
      'show_homes',
      {
        title: 'Show homes',
        description: 'Display homes from a search as cards. Call it once after search_homes, when the results are worth showing.',
        inputSchema: showInput,
        annotations: readOnly,
        _meta: ui,
      },
      (args) => reply(service.show(args)),
    );
  }
  registerAppTool(
    server,
    'compare_homes',
    {
      title: 'Compare homes',
      description: "Display two to four homes from one search or check side by side against the user's needs. Only when the user asks to compare: the cards from check_homes and show_homes already have a Compare button.",
      inputSchema: compareInput,
      annotations: readOnly,
      _meta: ui,
    },
    (args) => reply(service.compare(args)),
  );
  server.registerTool(
    'get_home_details',
    {
      title: 'Get home details',
      description: 'Everything known about one home from a search or check, plus questions to ask the agent about what is unknown.',
      inputSchema: detailsInput,
      annotations: readOnly,
    },
    (args) => reply(service.details(args)),
  );
  registerAppTool(
    server,
    'check_homes',
    {
      title: 'Check homes',
      description:
        "Verify up to six real homes against the user's needs and display them as cards, best fit first: miles or drive time to an address, nearby places, flood zones and California fire hazard zones are checked, and listing claims are labelled as claims. Use it for homes found on the web, or an address or listing the user gives you. Call it before mentioning any home you found elsewhere, even if every need is unverifiable, such as quiet or a big kitchen, or no need was given.",
      inputSchema: checkInput,
      annotations: readOnly,
      _meta: ui,
    },
    (args) => limited(() => service.check(args)),
  );
  registerAppResource(server, 'Homes', UI_URI, { mimeType: RESOURCE_MIME_TYPE }, async () => ({
    contents: [{ uri: UI_URI, mimeType: RESOURCE_MIME_TYPE, text: uiHtml, _meta: { ui: { prefersBorder: true } } }],
  }));
  return server;
}
