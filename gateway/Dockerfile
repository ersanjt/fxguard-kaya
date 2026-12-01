FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates unzip fonts-liberation libasound2 libatk-bridge2.0-0 libatk1.0-0 \
    libcups2 libdbus-1-3 libdrm2 libgbm1 libgtk-3-0 libnspr4 libnss3 \
    libx11-xcb1 libxcomposite1 libxdamage1 libxfixes3 libxkbcommon0 \
    libxrandr2 xdg-utils \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
ENV PUPPETEER_CACHE_DIR=/app/.cache/puppeteer

COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev \
    && ./node_modules/.bin/puppeteer browsers install chrome \
    && npm cache clean --force

COPY --chown=node:node . .
RUN chown -R node:node /app
USER node

EXPOSE 3001
CMD ["node", "src/index.js"]
