# Architecture

One server and one set of tools serve every assistant. The assistant understands the user; the server checks facts.

```mermaid
flowchart TB
  chatgpt[ChatGPT: cards] --> mcp
  claude[Claude: cards] --> mcp
  gemini[Gemini: text] --> mcp
  mcp["MCP layer: HTTP /mcp or stdio"] --> core
  subgraph core[Core library]
    filter[Filter homes] --> check[Check criteria] --> rank[Rank and explain]
  end
  core --> listings[(Listings: RentCast or sample)]
  core --> places[(Places: OpenStreetMap)]
  core --> routing[(Commute: OSRM)]
  core --> flood[(Flood zones: FEMA)]
  core --> fire[(Fire zones: CAL FIRE)]
```

## 1. Requirements

See [requirements.md](requirements.md).

## 2. Estimations

| Item | Estimate | Basis |
| --- | --- | --- |
| Free listing requests | 50 a month | RentCast free plan |
| Listings per request | Up to 500 | RentCast listings endpoint |
| Cost of a new area | 1 request per listing type, then cached for 24 hours | One request per city and type |
| Commute requests per search | 6 at most | Up to 500 homes, 90 per request |
| Flood and fire lookups per search | 50 at most | One request per home; the rest are marked not checked |
| Cache size | About 1 MB per area | 500 homes at 2 KB (assumed) |

## 3. Core entities

| Entity | What it holds |
| --- | --- |
| `Home` | Address, coordinates, price, size, features, agent, listing date |
| `Criterion` | The user's words, a kind, its parameters, and must or nice |
| `Check` | One criterion judged against one home: status, evidence, source |
| `Search` | The request, ranked homes with checks, and exclusion counts |

## 4. API

| Tool | Purpose | UI |
| --- | --- | --- |
| `search_homes` | Find and rank homes | No |
| `show_homes` | Display results from a search | Cards |
| `get_home_details` | Everything known about one home | No |
| `compare_homes` | Two to four homes side by side | Comparison |
| `check_homes` | Verify up to six real homes found elsewhere | Cards |

| HTTP route | Purpose |
| --- | --- |
| `POST /mcp` | MCP over Streamable HTTP |
| `GET /healthz` | Uptime check |

## 5. Design decisions

**The assistant finds, the server verifies.** Assistants can already search the web and read listing text and photos. They can't reliably work out commute times, distances or flood zones. `check_homes` joins the two, so HomieGPT is useful without a listing feed. `search_homes` and `show_homes` appear only when there is one.

**Claims are kept apart from facts.** When the assistant passes on a phrase from a listing, it is shown as the listing's claim. The server can't confirm the quote itself, so it never counts as met.

**The assistant parses, the server checks.** The assistant turns "close to a supermarket" into a typed criterion. The server never calls a model, so it costs the same and behaves the same for every assistant. When the two disagree, the user's words win: a need labelled in miles is checked in miles, even if the assistant sent a drive time.

**Criteria are one flat object.** A union type per kind would be tidier in TypeScript, but nested unions in tool schemas are handled differently by different assistants. A flat object with a `kind` field, validated on the server, is the safer shape.

**Search and display are separate tools.** The assistant can search, refine and reason without redrawing cards, then show the result once.

**Checks run cheapest first.** Listing facts, then places, then commute, then flood and fire zones. A home that misses a must-have drops out before the next stage costs anything.

**One ranking, with reasons.** Homes sort by must-haves missed, then needs confirmed, then claims, then price. The rule that decided each place is shown under **Details** on the card. The user can put one need first, but never above a missed must-have. The assistant is told to keep the order.

**Files, not a database.** Areas and searches are cached as JSON files. That suits a single instance and a local install. Move to Postgres when there is more than one instance.

**Everything ships as single files.** The cards are one HTML file built with React. Preact would save about 200 KB, but only 0.16 seconds on a slow device, so it wasn't worth running code on a library other than the one it's checked against. The server is one JavaScript file with its libraries inside and their licences beside it, so a container starts faster after sleeping. A test fails if the cards grow past 500 KB.

**UI follows the open MCP Apps standard.** There is no ChatGPT-only code path.

## 6. Bottlenecks and limitations

| Limit | Response |
| --- | --- |
| RentCast has no photos or descriptions | The assistant reads listing text; link to the listing and Street View |
| Homes the assistant finds may be stale or misread | Say availability is not confirmed, link to the listing, credit the listing for its facts |
| 50 free listing requests a month | 24-hour cache and a hard stop |
| Only the first 500 homes of a large city are loaded | Say so in the result; ZIP searches are more complete |
| Public map services are shared and rate limited | Cache, batch, limit flood lookups, degrade to unknown |
| Map servers go down, hang or refuse some hosts | Two servers each for places and drive times. The second is asked when the first fails or takes over 4 seconds. A server that let us down goes last for 5 minutes |
| One busy caller could fill the queue for a map service | Nobody waits in line longer than 10 seconds, so the queue clears itself |
| Brief network errors | One retry for the address, flood and fire services |
| One hanging service could hold up the answer | A check or search gives up on what's missing after 20 seconds, marks it unknown and returns the rest |
| The services' own rules | One address search a second at OpenStreetMap, one drive-time request a second and four place queries at once per server |
| Anyone can call a public server | Per-caller and overall rate limits, and a hard monthly stop on listing requests; add sign-in before wide release |
| Commute times ignore traffic | Labelled as an estimate without traffic |
| Fire zone maps cover California only, and leave out federal land | Unknown elsewhere, never "no hazard" |
| OpenStreetMap is incomplete | Evidence says "mapped", never "exists" |
| One instance only | Documented; Postgres is the next step |
