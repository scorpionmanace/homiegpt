# HomieGPT

**ChatGPT finds homes. HomieGPT tells you which ones really fit.**

Say what you need in your own words. HomieGPT checks every home against every need, ranks them, and shows how it knows. It works in ChatGPT, and any assistant that supports [MCP](https://modelcontextprotocol.io) can connect to it.

> "A 3-bed in San Jose under $1.6M, 35 minutes from Palo Alto, near a supermarket, with lots of light."

![Ranked home cards. Each need has an icon, a short value and a status mark.](docs/images/cards.png)

<sub>The preview, with invented homes. In ChatGPT the homes are real and link to their listings.</sub>

## What you can do

- **Ask for anything.** Needs that can't be checked are kept and shown as unknown, never dropped.
- **See why.** Each card shows its rank, and **Details** opens the evidence behind every need.
- **Re-rank by what matters.** Tap a need, such as the commute, and the cards re-sort. The assistant is told the new order.
- **Compare** two to four homes side by side.
- **Get questions for the agent** about whatever is still open on a home.

<details>
<summary>See the comparison</summary>

![Three homes side by side, one row for each need.](docs/images/compare.png)

</details>

## How it works

```mermaid
sequenceDiagram
  actor You
  participant A as ChatGPT
  participant H as HomieGPT
  participant D as Public data
  You->>A: Describe the home you want
  A->>A: Search the web for real listings
  A->>H: check_homes: up to 6 homes and your needs
  H->>D: Look up addresses, drive times, places, flood and fire zones
  D-->>H: Facts
  H-->>A: Ranked homes, with evidence for each need
  A-->>You: Cards and a short answer
  You->>A: Re-rank, compare or ask about a home
```

The assistant is good at finding homes and reading listings. It is poor at measuring them. So it does the finding, and the server does the checking, with no AI model of its own.

Every need gets one of four answers:

| Answer | Meaning |
| --- | --- |
| **Met** | The home meets it, and the card says how we know |
| **Missed** | The home doesn't meet it |
| **Listing says** | The listing claims it and nothing confirms it. It never counts as met |
| **Unknown** | It couldn't be checked, so there's a question for the agent instead |

Prices and sizes come from the listing page as the assistant read it, and **Details** says so.

## What gets checked

| Need | Source |
| --- | --- |
| Price, bedrooms, size, type, HOA fee | The listing, read by the assistant |
| Drive time to anywhere | OSRM |
| Miles to a particular address, such as your office | Address lookup, in a straight line |
| Shops, parks, schools, transit, gyms, pharmacies | © OpenStreetMap contributors, through public Overpass servers |
| Flood zone | FEMA National Flood Hazard Layer |
| Fire hazard zone (California) | CAL FIRE Fire Hazard Severity Zones |
| Address lookup | US Census Bureau, OpenStreetMap Nominatim |
| Anything else, such as light, noise or a big kitchen | The listing's own words, shown as a claim, or unknown |

No API key is needed for any of these.

## Architecture

```mermaid
flowchart LR
  chatgpt[ChatGPT] --> mcp
  claude[Claude] --> mcp
  gemini[Gemini] --> mcp
  mcp["MCP server"] --> core["Core: check, rank, explain"]
  mcp -. serves .-> ui["Cards UI (MCP Apps)"]
  core --> data[("Public data")]
  core -. optional .-> rentcast[("RentCast listings")]
```

- **One server for every assistant.** The cards follow the open MCP Apps standard, with no ChatGPT-only code. Every tool also returns a full text answer, for assistants that can't show cards.
- **Same request and data, same ranking.** The order comes from plain rules, not a model, and each card says what put it there.
- **Failures are visible.** If a data source is down, its needs become unknown. They never become a pass.
- **Fair housing.** It refuses to search or rank by who lives in an area.

The reasoning behind these choices is in [docs/architecture.md](docs/architecture.md).

## Run it

Needs Node 22 or later.

```bash
npm install
npm run build
npm start
```

The server is now at http://localhost:8787/mcp. The assistant searches the web for homes and passes them to HomieGPT to check.

To see the cards without an assistant, run `npm run demo` instead and open http://localhost:8787. The demo works offline on **invented homes and maps**, labelled as such.

## Connect an assistant

Tried by hand in ChatGPT so far. Claude and Gemini use the same server but haven't been tried yet.

| Assistant | How |
| --- | --- |
| **ChatGPT** (web) | Host the server on public HTTPS ([Render steps](docs/hosting.md#deploy-to-render)). Then Plugins → plus button → Add custom MCP server → `https://your-host/mcp`, no authentication. Needs a plan that allows custom MCP servers |
| **Claude** (web, desktop) | Add a custom connector with the same URL |
| **Claude Desktop** (local) | Add the block below to the MCP servers in its config file |
| **Gemini CLI** | `gemini mcp add --transport http homiegpt http://localhost:8787/mcp` |

```json
{
  "mcpServers": {
    "homiegpt": { "command": "node", "args": ["/path/to/homiegpt/dist/server/cli.js"] }
  }
}
```

## Add listings (optional)

Set `RENTCAST_API_KEY` (see `.env.example`) to let HomieGPT search listings itself. Requests stop at `RENTCAST_MONTHLY_LIMIT`. This path has only been tested with made-up responses, not yet with a live key.

## Tests

```bash
npm run lint             # code rules, including accessibility
npm test                 # unit and integration
npm run test:coverage    # the same, with coverage limits
npx playwright install chromium && npm run test:e2e
npm run smoke            # calls the real data services once
```

The end-to-end tests run the cards in a real browser and scan them for accessibility problems. No automated test can prove an assistant picks the right tool, so those prompts are [run by hand](docs/testing.md).

## Documentation

[Requirements](docs/requirements.md) · [Use cases](docs/use-cases.md) · [Architecture](docs/architecture.md) · [Tasks](docs/tasks.md) · [Testing](docs/testing.md) · [Hosting](docs/hosting.md)

## Privacy

- **No accounts and no tracking.** The server counts requests by network address for its rate limits, in memory and for a minute at a time. For ChatGPT that is OpenAI's address, not yours.
- **What leaves the server:** each home's address, and any address or city you want to be near or commute to, go to the address services above. Coordinates go to the drive-time, flood and fire services, and a wider area around the homes goes to the places service. These requests come from the server, not from you.
- **What is kept:** answers from those services are saved and reused for up to 90 days, and a set of checked homes for 7 days. On a free host, both are gone each time it sleeps.
- **What is logged:** timings and failures, not addresses.

Your assistant has its own privacy rules for what you type in the chat.

## Known limits

- No photos on the cards. RentCast has none, and listing sites' photos aren't ours to reuse.
- Homes found by the assistant vary from one search to the next, and may no longer be available.
- Commute times ignore traffic. Distances to places are in a straight line.
- Fire zones cover California only, without federal land. They rate the area, not one home or its insurance, and a city may have adopted a stricter map.
- No school ratings. Distance to a school works; the 1–10 scores on listing sites are licensed data.
- Prices, sizes and quotes are what the assistant read on the listing page. The server can't confirm them.
- The first request to a free host takes about a minute if the server was asleep.
- The public map services have usage limits, so a hosted server allows 30 checks a minute in total. A wide release would need its own map services and a sign-in.
- One server instance at a time: the cache is on disk.

## What's next

- School results from public data, and fire risk for the rest of the US
- A licensed listing feed, with photos
- Saved searches and alerts, which need accounts and a database

MIT licensed.
