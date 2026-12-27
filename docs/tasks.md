# Tasks

One pull request per piece of functionality, each with its own tests.

| PR | Scope | Requirements |
| --- | --- | --- |
| 1 | Docs, tooling and CI | — |
| 2 | Core: criteria, checks, ranking, comparison | F2–F6, N1, N4, N7 |
| 3 | Data: sample homes, RentCast, places, commute, flood | F1, F7, N5, N6 |
| 4 | MCP server over HTTP and stdio, Dockerfile | F7, F8, N2, N3 |
| 5 | Cards and comparison UI, preview host, e2e tests | F5, F8 |
| 6 | Plain JSON replies, so tunnels work | F8 |
| 7 | Bring PRs 2–6 into `main` | — |
| 8 | `check_homes`: verify homes the assistant finds; fix flood zone D | F7 |
| 9 | One visible ranking, re-rank by a need, shorter cards | F5 |
| 10 | California fire hazard zones | F2 |
| 11 | Render setup | F8 |
| 12 | Clearer unknowns; check homes before naming them | F3 |
| 13 | README with screenshots and diagrams | — |
| 14 | Work well on a free host | F5 |
| 15 | Rate limits | N5, N10 |
| 16 | Nearby places from servers that accept apps, with a backup | N4 |
| 17 | ESLint and Git hooks | — |
| 18 | Faster checks that survive outages | N4, N8 |
| 19 | Keyboard, screen reader, high contrast and large text fixes; OpenStreetMap credit | N9 |
| 20 | Bundled server for a faster cold start | — |
| 21 | Clearer description, privacy notes and up-to-date requirements | — |
| 22 | Distance to a particular address | F2 |
| 23 | Miles are checked as miles, whatever the assistant sends | F2 |

## Next

- [x] Run the live smoke test on the free data services (Dec 26, 2026)
- [ ] Run it with a real RentCast key
- [x] Try real searches in ChatGPT through a temporary tunnel (Dec 27, 2026)
- [x] Deploy to a permanent address
- [ ] Test the prompts in Claude and Gemini
- [ ] Search homes that aren't on the market, using property records
- [ ] Add rental listings straight from property managers, where their terms allow it
- [ ] Postgres, once more than one instance is needed
