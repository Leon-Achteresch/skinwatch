FROM oven/bun:1 AS web
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
RUN bun run build

FROM rust:1-bookworm AS server
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY src-tauri ./src-tauri
RUN cargo build --release --locked -p skinwatch-server && mkdir /data

FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=web /app/dist /app/dist
COPY --from=server /app/target/release/skinwatch-server /usr/local/bin/skinwatch-server
COPY --from=server --chown=nonroot:nonroot --chmod=700 /data /data
ENV SKINWATCH_DATA_DIR=/data SKINWATCH_BIND=0.0.0.0:47800 SKINWATCH_ASSETS=/app/dist
VOLUME /data
EXPOSE 47800
ENTRYPOINT ["/usr/local/bin/skinwatch-server"]
