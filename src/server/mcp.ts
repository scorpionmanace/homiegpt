import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { McpServer, type CallToolResult } from '@modelcontextprotocol/server';
import { UserFacingError } from '../providers/listings.js';
import { checkInput, compareInput, detailsInput, searchInput, showInput, type HomeService, type Reply } from './service.js';

export const UI_URI = 'ui://homiegpt/homes.html';
export const VERSION = '0.1.0';

export const INSTRUCTIONS = `Helps someone find a US home that fits their life.

Search as soon as you know a place and whether they want to buy or rent. Use sensible defaults, say what you assumed, then ask the one question that would narrow the results most.
Turn every need into a criterion. When a need can't be checked, use kind "unverifiable"; never drop it silently.
After a useful search, call show_homes to display the results. Refine by calling search_homes again with the full, updated list of criteria.
Report "unknown" as unknown. Never present it as met, and never invent facts about a home.
For a specific address, or a home found elsewhere, use check_home.
Never search or rank by who lives in an area. Offer objective needs instead.`;

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

/** Turns expected problems into advice the assistant can act on, and hides everything else. */
async function reply(work: Promise<Reply>): Promise<CallToolResult> {
  try {
    const { text, data } = await work;
    return { content: [{ type: 'text', text }], structuredContent: data };
  } catch (error) {
    if (!(error instanceof UserFacingError)) console.error(error);
    const text = error instanceof UserFacingError ? error.message : 'Something went wrong on the server. Try again.';
    return { content: [{ type: 'text', text }], isError: true };
  }
}

export function createServer(service: HomeService, uiHtml: string): McpServer {
  const server = new McpServer({ name: 'homiegpt', title: 'Homie', version: VERSION }, { instructions: INSTRUCTIONS });
  const ui = { ui: { resourceUri: UI_URI } };

  server.registerTool(
    'search_homes',
    {
      title: 'Search homes',
      description:
        "Find US homes for sale or rent and rank them against the user's needs. Returns each need as met, missed or unknown, with evidence. Also use it to refine: send the full updated criteria.",
      inputSchema: searchInput,
      annotations: readOnly,
    },
    (args) => reply(service.search(args)),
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
  registerAppTool(
    server,
    'compare_homes',
    {
      title: 'Compare homes',
      description: "Display two to four homes from one search side by side against the user's needs.",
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
      description: 'Everything known about one home from a search, plus questions to ask the agent about what is unknown.',
      inputSchema: detailsInput,
      annotations: readOnly,
    },
    (args) => reply(service.details(args)),
  );
  server.registerTool(
    'check_home',
    {
      title: 'Check any address',
      description:
        "Check one US address against the user's needs, whether or not it is listed here. Use it when the user names an address or pastes a listing. Does not confirm the home is available.",
      inputSchema: checkInput,
      annotations: readOnly,
    },
    (args) => reply(service.check(args)),
  );
  registerAppResource(server, 'Homes', UI_URI, { mimeType: RESOURCE_MIME_TYPE }, async () => ({
    contents: [{ uri: UI_URI, mimeType: RESOURCE_MIME_TYPE, text: uiHtml, _meta: { ui: { prefersBorder: true } } }],
  }));
  return server;
}
