# Hosting

Use both modes. They run the same code.

| Assistant | Local package (stdio) | Hosted server (HTTPS) |
| --- | --- | --- |
| ChatGPT on the web | No | **Required** |
| Claude on the web and mobile | No | Yes |
| Claude Desktop | Yes | Yes |
| Gemini app | No | Yes |
| Gemini CLI | Yes | Yes |

ChatGPT connects from OpenAI's servers, so it can't load a package from your computer. It needs a public HTTPS address. Plan limits apply: check that your ChatGPT plan can add a custom MCP server.

## Recommendation

- **For reviewers and ChatGPT:** one small Node container, always on if the budget allows, from the `Dockerfile`. Any container host works.
- **For developers:** the local package, with no hosting.

Serverless functions are a poor fit today: searches are saved on disk, and they would be lost between requests.

## Deploy to Render

`render.yaml` describes the service. In Render: New → Blueprint → pick this repository → Apply. Then connect `https://<your-service>.onrender.com/mcp`.

- It uses the free plan, which sleeps after 15 idle minutes. The next request takes about a minute while it wakes. Open `/healthz` first, or change `plan` to `0.5c-512mb` to keep it always on.
- It has no disk, so sleeping or redeploying clears the cache and saved searches. Cards already in a chat keep working, including **Compare**, but asking the assistant about one of those homes may need a new check. Before adding a `RENTCAST_API_KEY`, attach a disk at `/data`, or a redeploy resets the monthly request count.
- With your GitHub account connected to Render, every push to `main` redeploys it. A service made from the public repository address alone doesn't: use Manual Deploy → Deploy latest commit.

## Try it in ChatGPT without hosting

A temporary tunnel gives your local server a public address:

```bash
npm start
cloudflared tunnel --url http://localhost:8787   # in a second terminal
```

In ChatGPT on the web: Plugins → Add → Add custom MCP server. Use the printed address plus `/mcp`, and set Authentication to none. The address changes each time the tunnel starts, so use a real host for anyone else.

`gemini-extension.json` works from a built checkout: run `npm run build`, then `gemini extensions link .`. Installing straight from GitHub won't work, because the build output isn't committed.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `RENTCAST_API_KEY` | none | Adds our own listing search. Without it, the assistant finds homes and the server checks them |
| `HOMIEGPT_SAMPLE` | off | `1` uses invented homes and maps, offline |
| `RENTCAST_MONTHLY_LIMIT` | `45` | Hard stop for listing requests |
| `HOMIEGPT_DATA_DIR` | `~/.homiegpt` | Cache location. Mount a disk here |
| `HOMIEGPT_CHECKS_PER_MINUTE` | `30` | Searches and checks a minute for everyone together. One caller gets a third. `0` turns limits off |
| `PORT` | `8787` | HTTP port |

Never commit the key. Set it in the host's secret settings.

### Rate limits

A public server has no sign-in, so it limits use in two places. Counts are per minute and kept in memory.

| Limit | One caller | Everyone |
| --- | --- | --- |
| Searches and checks, which reach the map services | 10 | 30 |
| All requests | 120 | 600 |

Over the first limit, the assistant is told to wait and by how long. Over the second, the server answers 429. Callers are told apart by the address Cloudflare reports, which Render provides. On a host without Cloudflare, only the limit for everyone can be relied on. The local package and the demo have no limits.
