FROM node:24-alpine

WORKDIR /app

ENV NODE_ENV=production
ENV PATCHWATCH_HOST=0.0.0.0

COPY package.json ./
COPY server.mjs ./
COPY fixtures ./fixtures
COPY public ./public
COPY src ./src

RUN mkdir -p /app/data \
  && chown -R node:node /app

USER node

VOLUME ["/app/data"]
EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PATCHWATCH_PORT || 4173) + '/api/health').then((response) => { if (!response.ok) process.exit(1); }).catch(() => process.exit(1))"

CMD ["npm", "start"]
