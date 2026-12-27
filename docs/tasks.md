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

## Next

- [x] Run the live smoke test on the free data services (Dec 26, 2026)
- [ ] Run it with a real RentCast key
- [ ] Deploy, then test the prompts in ChatGPT, Claude and Gemini
- [ ] Search homes that aren't on the market, using property records
- [ ] Add rental listings straight from property managers, where their terms allow it
- [ ] Postgres, once more than one instance is needed
