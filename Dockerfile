# Humpty & Dumpty: one container serves the API and the built web app on :8787.
# NOTE: written without Docker available on the author's machine: NEVER built or run by the author. Build it once and check /api/health before relying on it.
# Optional in-process embeddings (HD_EMBED=local) need @huggingface/transformers, which this production image does not install; without it HD_EMBED=auto falls back to TF-IDF.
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
COPY docs/openapi.json docs/openapi.json
COPY --from=build /app/web/dist web/dist
RUN mkdir /data && chown node:node /data
VOLUME /data
EXPOSE 8787
WORKDIR /app/server
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Platform volumes (Render disks, Fly volumes) mount root-owned, which the unprivileged "node" user cannot write.
# So the container starts as root only long enough to chown the data dir, then drops to "node" before running the app.
# (setpriv ships in the Debian base image. If you run with `--user node` the chown is skipped and it just runs.)
ENTRYPOINT ["sh", "-c", "if [ \"$(id -u)\" = 0 ]; then chown -R node:node \"${HD_DATA_DIR:-/data}\" 2>/dev/null; exec setpriv --reuid=node --regid=node --init-groups \"$@\"; fi; exec \"$@\"", "hd-entry"]
CMD ["node", "--experimental-sqlite", "src/index.ts"]
