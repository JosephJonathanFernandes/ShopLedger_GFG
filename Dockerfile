# ShopLedger — production image (single container, JSON store on a volume)
FROM node:20-alpine

WORKDIR /app
ENV NODE_ENV=production

# Install production deps first for layer caching
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.js config.js ./
COPY lib ./lib
COPY routes ./routes
COPY public ./public
COPY scripts ./scripts

# Non-root user; data volume must be writable
RUN addgroup -S shopledger && adduser -S shopledger -G shopledger \
  && mkdir -p /data && chown -R shopledger:shopledger /app /data
USER shopledger

ENV PORT=3000 SHOPLEDGER_DB=/data/db.json
EXPOSE 3000
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "server.js"]
