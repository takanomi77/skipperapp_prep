FROM node:26-alpine

WORKDIR /app

RUN echo "os-refresh 2026-12-01.175601" && apk upgrade --no-cache

COPY . .

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

USER node

CMD ["node", "server.js"]
