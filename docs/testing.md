# Testing

| Layer | What it proves | Command |
| --- | --- | --- |
| Unit | Criteria, ranking, fair-housing guard, data parsing | `npm test` |
| Integration | A real MCP client against the real server, over HTTP and stdio | `npm test` |
| End to end | The cards in a real browser, inside a standard MCP Apps host | `npm run test:e2e` |
| Live smoke | The real data services still answer in the expected shape | `npm run smoke` |

The CI workflow is in `ci/github-actions.yml`. To turn it on, run `mkdir -p .github/workflows && git mv ci/github-actions.yml .github/workflows/ci.yml`, then commit and push. It runs the first three layers on every pull request and fails below 95% line coverage. Live smoke is manual, because it spends quota and depends on outside services.

No automated test can prove that ChatGPT, Claude or Gemini picks the right tool. Run the prompts in [use-cases.md](use-cases.md) by hand in each one before a release, and record the results here.

| Prompt | ChatGPT | Claude | Gemini |
| --- | --- | --- | --- |
| U1–U9 | Not run yet | Not run yet | Not run yet |
