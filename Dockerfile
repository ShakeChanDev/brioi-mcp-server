FROM node:22-alpine

LABEL io.modelcontextprotocol.server.name="io.github.ShakeChanDev/brioi-mcp-server"
LABEL org.opencontainers.image.source="https://github.com/ShakeChanDev/brioi-mcp-server"
LABEL org.opencontainers.image.description="Live Brioi multimodal AI API pricing lookup and cost estimation MCP server"
LABEL org.opencontainers.image.licenses="MIT"

WORKDIR /app
COPY package.json ./
COPY src ./src

ENTRYPOINT ["node", "src/server.mjs"]
