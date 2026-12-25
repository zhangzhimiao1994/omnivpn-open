FROM node:22-alpine
WORKDIR /app
COPY sync-server/package.json sync-server/tsconfig.json ./
COPY tsconfig.base.json ../tsconfig.base.json
COPY sync-server/src ./src
RUN npm install && npm run build
ENV OMNISYNC_HOST=0.0.0.0
ENV OMNISYNC_PORT=8787
ENV OMNISYNC_DIR=/data/vaults
EXPOSE 8787
CMD ["node", "dist/index.js"]
