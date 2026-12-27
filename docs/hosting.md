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

- **For reviewers and ChatGPT:** one small always-on Node container with a disk, from the `Dockerfile`. Any container host works.
- **For developers:** the local package, with no hosting.

Serverless functions are a poor fit today. The cache is on disk, and losing it would spend the monthly listing quota again.

`gemini-extension.json` works from a built checkout: run `npm run build`, then `gemini extensions link .`. Installing straight from GitHub won't work, because the build output isn't committed.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `RENTCAST_API_KEY` | none | Turns on live data. Without it, the server uses sample data |
| `RENTCAST_MONTHLY_LIMIT` | `45` | Hard stop for listing requests |
| `HOMIEGPT_DATA_DIR` | `~/.homiegpt` | Cache location. Mount a disk here |
| `PORT` | `8787` | HTTP port |

Never commit the key. Set it in the host's secret settings.
