FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install
COPY . .
RUN npm run build

FROM alpine:3.20
WORKDIR /app
COPY --from=build /app/dist/quillion-web/browser /dist
CMD ["sh", "-c", "rm -rf /out/* && cp -r /dist/* /out/"]
