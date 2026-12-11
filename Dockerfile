# syntax=docker/dockerfile:1
# Multi-stage build: production dependencies once, a small non-root runtime image,
# and a "test" target that adds the test suite.

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:22-alpine AS runtime
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json index.html ./
COPY --chown=node:node css ./css
COPY --chown=node:node js ./js
COPY --chown=node:node server ./server
COPY --chown=node:node scripts/migrate-shares.js scripts/refresh-summaries.js ./scripts/
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/index.js"]

FROM runtime AS test
ENV NODE_ENV=test
COPY --chown=node:node tests ./tests
CMD ["sh", "-c", "node --test tests/*.test.js"]
