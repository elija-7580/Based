# based-server (TypeScript, ADR 0011) – Sync v2, /collab, MCP, Dateien. BSD-75: läuft nicht als root, Dateisystem
# schreibgeschützt bis auf /data (siehe docker-compose.yml), HEALTHCHECK auf /health.
FROM node:22-bookworm-slim
ENV CI=1 PNPM_HOME=/pnpm NODE_ENV=production
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /app
# Agenten mit Abo: die offiziellen CLIs (Claude Code, Codex) und ihre ACP-Adapter, fest im Image (das Dateisystem ist
# zur Laufzeit schreibgeschützt). Ohne sie bauen: --build-arg BASED_AGENT_CLIS=0.
# Weitere Abo-CLIs (npm-Pakete, Leerzeichen getrennt). Jede CLI, deren Befehl im PATH liegt, bietet der Server an;
# z. B. --build-arg BASED_EXTRA_CLIS="@google/gemini-cli opencode-ai @github/copilot @qwen-code/qwen-code".
# Steht VOR dem Quellcode, damit ein Update nur die kleinen Schichten danach neu baut, und ohne npm-Cache im Image
# (spart rund 1 GB; die Platte kleiner Server ist knapp).
ARG BASED_AGENT_CLIS=1
ARG BASED_EXTRA_CLIS="@google/gemini-cli opencode-ai @github/copilot"
RUN if [ "$BASED_AGENT_CLIS" = "1" ]; then npm install -g --no-fund --no-audit @anthropic-ai/claude-code @openai/codex @agentclientprotocol/claude-agent-acp @agentclientprotocol/codex-acp; fi \
 && if [ -n "$BASED_EXTRA_CLIS" ]; then npm install -g --no-fund --no-audit $BASED_EXTRA_CLIS; fi \
 && npm cache clean --force && rm -rf /root/.npm
# Nur was der Server braucht (Workspace-Pakete werden als Quelle per tsx geladen).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/server ./apps/server
RUN pnpm install --frozen-lockfile --filter @based/server... \
 && mkdir -p /data && chown node:node /data
COPY deploy/agents.json deploy/entrypoint.sh /app/deploy/
USER node
VOLUME /data
# HOME liegt im Volume: dort legen die CLIs ihre Anmeldung ab, sie übersteht Neustart und neues Image.
ENV BASED_DB=/data/based.sqlite BASED_PORT=8787 BASED_HOST=0.0.0.0 \
    HOME=/data/home BASED_CODING_ROOTS=/data/agents BASED_CODING_AGENTS=/app/deploy/agents.json \
    DISABLE_AUTOUPDATER=1
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.BASED_PORT||8787)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
WORKDIR /app/apps/server
ENTRYPOINT ["/bin/sh", "/app/deploy/entrypoint.sh"]
