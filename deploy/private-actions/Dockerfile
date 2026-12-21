# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
FROM node:22-bookworm-slim AS tested
WORKDIR /opt/private-actions
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY src ./src
COPY test ./test
USER 10001:10001
RUN node --test test/*.test.mjs

FROM node:22-bookworm-slim
WORKDIR /opt/private-actions
COPY --from=tested /opt/private-actions/node_modules ./node_modules
COPY --from=tested /opt/private-actions/src ./src
USER 10001:10001
ENTRYPOINT ["node","src/start.mjs"]
CMD ["serve","/policy/config.json"]
