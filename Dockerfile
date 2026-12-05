FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --chown=node:node src ./src
COPY --chown=node:node web ./web
COPY --chown=node:node test ./test
USER node
ENV NODE_ENV=production
CMD ["node", "src/gateway.js"]
