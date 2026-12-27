# homiegpt

Find US homes by any criteria from ChatGPT, Claude or Gemini. Every match comes with evidence.

> "A 3-bed in San Jose under $1.6M, 35 minutes from Palo Alto, near a supermarket, with lots of light."

Most home search tools offer fixed filters. homiegpt checks each need you mention against each home and shows the result: **met**, **missed** or **unknown**, and how it knows. What it can't check, it says so and gives you a question for the agent.

## Try it in a minute

```bash
npm install
npm run build
npm start
```

Open http://localhost:8787 to see the cards. No keys are needed: without one, the server uses **invented sample homes**, labelled as such, in San Jose, Austin and Chicago.

## Connect an assistant

| Assistant | How |
| --- | --- |
| **ChatGPT** (web) | Host the server on public HTTPS. Then Plugins → plus button → Add custom MCP server → `https://your-host/mcp`, no authentication. Needs a plan that allows custom MCP servers |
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

## Use live data

Set `RENTCAST_API_KEY` (see `.env.example`), then run `npm run smoke` to confirm every data service answers. Requests stop at `RENTCAST_MONTHLY_LIMIT`.

| Data | Source |
| --- | --- |
| Listings and property records | RentCast |
| Shops, parks, schools, transit | © OpenStreetMap contributors, through Overpass |
| Drive times | OSRM |
| Flood zones | FEMA National Flood Hazard Layer |
| Addresses | US Census Bureau, OpenStreetMap Nominatim |

## Tests

```bash
npm test                 # unit and integration
npm run test:coverage    # the same, with coverage limits
npx playwright install chromium && npm run test:e2e
```

## Documentation

[Requirements](docs/requirements.md) · [Use cases](docs/use-cases.md) · [Architecture](docs/architecture.md) · [Tasks](docs/tasks.md) · [Testing](docs/testing.md) · [Hosting](docs/hosting.md)

## Known limits

- No photos or listing descriptions, because the listing source doesn't provide them.
- Commute times ignore traffic. Distances to places are in a straight line.
- One server instance at a time: the cache is on disk.

MIT licensed.
