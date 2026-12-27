# homiegpt

Find US homes by any criteria from ChatGPT, Claude or Gemini. Every match comes with evidence.

> "A 3-bed in San Jose under $1.6M, 35 minutes from Palo Alto, near a supermarket, with lots of light."

The assistant finds homes. homiegpt tells you which ones really fit. It checks each need you mention against each home and shows the result: **met**, **missed**, **claimed by the listing** or **unknown**, and how it knows. What it can't check, it says so and gives you a question for the agent.

Commute times, nearby places, flood zones and California fire zones come from live public sources. No API key is needed.

## Run it

```bash
npm install
npm run build
npm start
```

The server is now at http://localhost:8787/mcp. The assistant searches the web for homes and passes them to homiegpt to check.

To see the cards without an assistant, run `npm run demo` instead and open http://localhost:8787. The demo works offline on **invented homes and maps**, labelled as such.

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

## Add listings (optional)

Set `RENTCAST_API_KEY` (see `.env.example`) to let homiegpt search listings itself. Requests stop at `RENTCAST_MONTHLY_LIMIT`. Run `npm run smoke` to confirm every data service answers.

| Data | Source |
| --- | --- |
| Listings and property records | RentCast |
| Shops, parks, schools, transit | © OpenStreetMap contributors, through Overpass |
| Drive times | OSRM |
| Flood zones | FEMA National Flood Hazard Layer |
| Fire hazard zones (California) | CAL FIRE Fire Hazard Severity Zones |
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

- No photos on the cards. RentCast has none, and listing sites' photos aren't ours to reuse.
- Homes found by the assistant vary from one search to the next, and may no longer be available.
- Commute times ignore traffic. Distances to places are in a straight line.
- Fire zones cover California only, without federal land. They rate the area, not one home or its insurance, and a city may have adopted a stricter map.
- No school ratings. Distance to a school works; the 1–10 scores on listing sites are licensed data.
- One server instance at a time: the cache is on disk.

MIT licensed.
