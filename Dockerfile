# Humpty & Dumpty: one container serves the API and the built web app on :8787.
# NOTE: written without Docker available on the author's machine. Build it once and check /api/health before relying on it.
FROM node:24-slim AS build
# onnxruntime-node (via kokoro-js) otherwise tries to download CUDA binaries that 404 on Linux
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-slim
ENV NODE_ENV=production HD_HOST=0.0.0.0 PORT=8787 HD_DATA_DIR=/data
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev -w server
COPY server server
COPY shared shared
COPY --from=build /app/web/dist web/dist
RUN mkdir /data && chown node:node /data
VOLUME /data
EXPOSE 8787
USER node
WORKDIR /app/server
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--experimental-sqlite", "src/index.ts"]
