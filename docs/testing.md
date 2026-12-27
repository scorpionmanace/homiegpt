# Testing

| Layer | What it proves | Command |
| --- | --- | --- |
| Lint | Code rules, including types, React hooks and accessibility. The core imports no server or UI code | `npm run lint` |
| Unit | Criteria, ranking, fair-housing guard, data parsing | `npm test` |
| Integration | A real MCP client against the real server, over HTTP and stdio | `npm test` |
| End to end | The cards in a real browser, inside a standard MCP Apps host | `npm run test:e2e` |
| Accessibility | WCAG 2.2 AA scans, plus focus, announcements, high contrast and 200% text. Not yet tried with a real screen reader | `npm run test:e2e` |
| Live smoke | The real data services still answer in the expected shape | `npm run smoke` |

Git hooks run the quick checks for you, through Husky: ESLint on the files in each commit, then types and unit tests before a push. `npm install` sets them up. Use `git commit --no-verify` to skip them in an emergency.

The CI workflow is in `ci/github-actions.yml`. To turn it on, run `mkdir -p .github/workflows && git mv ci/github-actions.yml .github/workflows/ci.yml`, then commit and push. It runs every layer except live smoke on every pull request and fails below 95% line coverage. Live smoke is manual, because it spends quota and depends on outside services.

No automated test can prove that ChatGPT, Claude or Gemini picks the right tool. Run the prompts in [use-cases.md](use-cases.md) by hand in each one before a release, and record the results here.

Without a listing key, so the assistant finds the homes. Run on Dec 26 and 27, 2026.

| Prompt | ChatGPT | Claude | Gemini |
| --- | --- | --- | --- |
| Buy in San Jose: budget, commute, groceries, light (U10) | Works: real homes, cards, claims kept apart | Not run | Not run |
| Compare homes (U6) | Works | Not run | Not run |
| Rent in Austin near a park, then **Questions** on a card | Works | Not run | Not run |
| Safe neighborhood with good schools | Works: nothing confirmed, and it says so | Not run | Not run |
| Quiet rental with a big kitchen in Oakland | Skipped the check at first; fixed in PR 12 | Not run | Not run |
| U1–U5 with `search_homes` | Needs a listing key | Not run | Not run |
