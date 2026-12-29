# based-server (TypeScript, ADR 0011) – Sync v2, /collab, MCP, Dateien. BSD-75: läuft nicht als root, Dateisystem
# schreibgeschützt bis auf /data (siehe docker-compose.yml), HEALTHCHECK auf /health.
# Gleicher MIT-Stand wie in der Mac-App. Nur das lokale CPU-Programm und die Lizenz kommen ins Image.
FROM node:22-bookworm-slim AS voice
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates cmake g++ make curl \
 && curl -fsSL --retry 3 https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/48f628a84833905ee4a0658ee6d4a5c915ce1997 -o /tmp/whisper.tar.gz \
 && echo '17c4189d2ba98fedac681dc76944476217008f2c7268784bd519bf069ca37e3a  /tmp/whisper.tar.gz' | sha256sum -c - \
 && mkdir /src && tar -xzf /tmp/whisper.tar.gz --strip-components=1 -C /src \
 && cmake -S /src -B /build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
    -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF -DWHISPER_CURL=OFF -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF \
 && cmake --build /build --target whisper-cli --parallel 2

FROM node:22-bookworm-slim AS server
# Codex uses the system trust store for provider sign-in and API requests.
COPY --from=voice /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=voice /build/bin/whisper-cli /usr/local/bin/whisper-cli
COPY --from=voice /src/LICENSE /usr/local/share/doc/whisper.cpp/LICENSE
ENV BASED_WHISPER_BIN=/usr/local/bin/whisper-cli BASED_WHISPER_THREADS=2
# ffmpeg dekodiert Sprachnotizen vom Handy (webm, m4a) und von der Uhr (m4a), damit der Server sie ohne geöffnete App
# transkribiert. Eigenes Programm aus Debian (LGPL/GPL), nur aufgerufen, nicht eingebunden.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
ENV BASED_FFMPEG_BIN=/usr/bin/ffmpeg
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
# Nur was der Server braucht (Workspace-Pakete liegen als Quelle bei; Befehle von Hand laufen darüber per tsx).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/server ./apps/server
RUN pnpm install --frozen-lockfile --filter @based/server... \
 && mkdir -p /data /browser-socket && chown node:node /data /browser-socket
# Server bündeln und den übersetzten Code mitliefern: /tmp ist im Container leer (tmpfs), sonst übersetzt jeder Start alles
# neu. Der Probelauf dabei lässt den Bau scheitern, wenn das Bündel nicht startet. Das Ergebnis gehört danach root.
RUN cd apps/server && node scripts/bundle.mjs && install -d -o node -g node dist/cache \
 && setpriv --reuid=node --regid=node --clear-groups node scripts/bundle.mjs --warm \
 && chown -R root:root dist/cache && chmod -R a+rX dist/cache
COPY deploy/agents.json deploy/entrypoint.sh deploy/clis.sh /app/deploy/
COPY LICENSE /app/LICENSE
RUN ln -s /app/deploy/clis.sh /usr/local/bin/based-clis
# Versionen für alle (deploy/build-image.sh). Beim eigenen Bau leer: dann sagt BASED_BUILD aus .env, was läuft.
ARG BASED_VERSION=""
ARG BASED_REVISION=""
# „stable“ im Image für alle: Based bietet dort keine Claude-Anmeldung an und nimmt keinen Claude-Abo-Token entgegen.
ARG BASED_CHANNEL=""
LABEL org.opencontainers.image.title="based-server" \
      org.opencontainers.image.source="https://github.com/elija-7580/Based" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later" \
      org.opencontainers.image.version="$BASED_VERSION" \
      org.opencontainers.image.revision="$BASED_REVISION"
USER node
VOLUME /data
# HOME liegt im Volume: dort legen die CLIs ihre Anmeldung ab, sie übersteht Neustart und neues Image.
ENV BASED_DB=/data/based.sqlite BASED_PORT=8787 BASED_HOST=0.0.0.0 \
    HOME=/data/home BASED_CODING_ROOTS=/data/agents BASED_CODING_AGENTS=/app/deploy/agents.json \
    DISABLE_AUTOUPDATER=1 BASED_BUILD=${BASED_VERSION:-unknown} BASED_CHANNEL=$BASED_CHANNEL
# Agenten-CLIs, die jemand selbst dazuholt (clis.sh). Zuletzt im PATH: Programme des Images gehen immer vor.
ENV PATH=$PATH:/data/clis/bin
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.BASED_PORT||8787)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
WORKDIR /app/apps/server
ENTRYPOINT ["/bin/sh", "/app/deploy/entrypoint.sh"]

# Browser der Agenten in einem eigenen Container (docs/agent-browser.md): derselbe Code, dazu Chromium aus Debian. Gebaut
# wird das nur mit dem Profil `browser` (deploy/docker-compose.yml); das Image des Servers bleibt ohne.
FROM server AS browser
USER root
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /browser-data && chown node:node /browser-data
USER node
ENV HOME=/tmp BASED_BROWSER_EXECUTABLE=/usr/bin/chromium BASED_BROWSER_DATA=/browser-data BASED_BROWSER_SOCKET=/browser-socket/browser.sock
HEALTHCHECK NONE
ENTRYPOINT ["node", "--import", "tsx", "src/agent-browser/start.ts"]

# Ohne Angabe entsteht der Server.
FROM server
