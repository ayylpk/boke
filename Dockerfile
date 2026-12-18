FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts --no-fund --no-audit
COPY . .
ARG SITE_URL
RUN test -n "$SITE_URL" && npm test

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8766
RUN mkdir -p /app/.data && chown node:node /app/.data
COPY --from=build /app/dist ./dist
COPY server/ ./server/
COPY scripts/backup.mjs ./scripts/
USER node
EXPOSE 8766
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["node","-e","fetch('http://127.0.0.1:8766/knowledge.html',{method:'HEAD'}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","server/start.mjs"]
