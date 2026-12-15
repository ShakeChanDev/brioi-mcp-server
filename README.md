# Brioi MCP Server

[![Glama MCP Server Score](https://glama.ai/mcp/servers/ShakeChanDev/brioi-mcp-server/badges/score.svg)](https://glama.ai/mcp/servers/ShakeChanDev/brioi-mcp-server)

Zero-dependency Model Context Protocol (MCP) server for checking live [Brioi](https://brioi.com/en/) multimodal AI API pricing (LLMs, video, image, and audio models) and estimating workload budgets directly inside Claude Desktop, Cursor, or Claude Code.

No API key is required: all tools read Brioi's public live pricing catalog at [`https://brioi.com/pricing/data.json`](https://brioi.com/pricing/data.json) (5-minute in-memory cache).

## Try Online on Glama

You can view this server on the [Glama MCP Server Directory](https://glama.ai/mcp/servers/ShakeChanDev/brioi-mcp-server) before installing it locally:

- Browse all exposed tools (`list_brioi_models`, `get_brioi_model_price`, `estimate_brioi_cost`) and check the server's quality score
- Test the server online using [MCP Inspector](https://glama.ai/mcp/inspector)

<a href="https://glama.ai/mcp/servers/ShakeChanDev/brioi-mcp-server">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/ShakeChanDev/brioi-mcp-server/badge" alt="Brioi MCP Server" />
</a>

## Tools Included

1. **`list_brioi_models`** — Browse and filter live models by modality (`language`, `video`, `image`, `multimodal`), vendor (`Anthropic`, `OpenAI`, `Google`, `ByteDance`, `Kuaishou`, `Alibaba`, `DeepSeek`, etc.), or keyword.
2. **`get_brioi_model_price`** — Inspect full USD/CNY rates, resolution/call/cap tiers, supported protocols (`openai`, `anthropic`, `gemini`, `openai-video`, `image-generation`), official vendor reference pricing, and documentation links.
3. **`estimate_brioi_cost`** — Deterministic cost estimation across all four Brioi billing models:
   - Per-million tokens (LLMs, with prompt cache read breakdown)
   - Per-second video and audio (`480p` / `720p` / `1080p` / `4k`)
   - Per-call image tiers (`1K`–`8K`)
   - Capped image-token billing (`outputFloor` to `capPerImage` range)

## Quick Start

### Option 1: Docker / GHCR (Official MCP Registry)

Published in the Official MCP Registry as `io.github.ShakeChanDev/brioi-mcp-server`:

```json
{
  "mcpServers": {
    "brioi-pricing": {
      "command": "docker",
      "args": ["run", "-i", "--rm", "ghcr.io/shakechandev/brioi-mcp-server:0.1.0"]
    }
  }
}
```

### Option 2: Run Locally with Node.js 20+

```bash
git clone https://github.com/ShakeChanDev/brioi-mcp-server.git
cd brioi-mcp-server
npm test
node src/server.mjs
```

```json
{
  "mcpServers": {
    "brioi-pricing": {
      "command": "node",
      "args": ["/absolute/path/to/brioi-mcp-server/src/server.mjs"]
    }
  }
}
```

You can override the catalog URL or point to a local snapshot via `BRIOI_PRICING_URL`.

## Companion Agent Skill

For coding-agent SDK instructions (`OpenAI`, native `Anthropic /v1/messages` with prompt caching, and unified `/v1/videos`), see [`brioi-agent-skill`](https://github.com/ShakeChanDev/brioi-agent-skill).

## Links

- Live Pricing Table: https://brioi.com/en/pricing/
- API Documentation: https://brioi.com/en/docs/
- Integrations Guide: https://brioi.com/en/integrations/
- Machine-Readable Catalog: https://brioi.com/pricing/data.json
- APIs.json Discovery: https://brioi.com/apis.json

## License

MIT
