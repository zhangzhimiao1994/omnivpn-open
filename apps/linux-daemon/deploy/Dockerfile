FROM node:22-alpine AS base
WORKDIR /app
RUN apk add --no-cache curl ca-certificates tzdata iproute2 iptables nftables

COPY package.json tsconfig.base.json ./
COPY packages/core ./packages/core
COPY packages/ui ./packages/ui
COPY apps/linux-daemon ./apps/linux-daemon
COPY scripts ./scripts

RUN npm install && npm run build:core && npm run build:ui && npm run build:linux && node scripts/sync-all-platforms.mjs

ENV OMNIVPN_HOST=0.0.0.0
ENV OMNIVPN_PORT=19090
ENV OMNIVPN_DATA_DIR=/data
EXPOSE 19090 7890 14443 14444/udp

CMD ["node", "apps/linux-daemon/dist/server.js"]
