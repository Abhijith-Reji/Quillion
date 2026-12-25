# Build stage
FROM node:22-bookworm-slim AS build
WORKDIR /app

# Build tools needed only if argon2 compiles from source
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY apps/api/package.json ./apps/api/
RUN npm --prefix apps/api install

COPY apps/api/tsconfig.json ./apps/api/
COPY apps/api/src ./apps/api/src
RUN npm --prefix apps/api run build

# Runtime stage
FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

# Optional local OCR dependencies for scanned/image-only PDFs
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng poppler-utils \
  && rm -rf /var/lib/apt/lists/*

COPY --from=build /app/apps/api/package.json ./apps/api/
COPY --from=build /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY db/migrations ./db/migrations

RUN mkdir -p /data/uploads && chown -R node:node /data/uploads /app

WORKDIR /app/apps/api
USER node
EXPOSE 3000

CMD ["sh", "-c", "node dist/db/migrate.js && node dist/server.js"]
