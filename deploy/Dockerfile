FROM oven/bun:1.4-slim AS web
WORKDIR /src
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY index.html tsconfig.json vite.config.ts ./
COPY public public
COPY src src
RUN bun run vite build && chmod -R a+rX dist

FROM rust:1.99-slim-trixie AS server
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates crates
RUN --mount=type=cache,target=/usr/local/cargo/registry --mount=type=cache,target=/src/target \
    sed -i 's/^members = .*/members = ["crates\/*"]/' Cargo.toml \
    && find crates -type f -exec touch {} + \
    && cargo build --release -p skinwatch-server \
    && cp target/release/skinwatch-server /skinwatch-server

FROM debian:trixie-slim
LABEL app=skinwatch
RUN --mount=type=tmpfs,target=/var/lib/apt/lists \
    apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates sqlite3 \
    && install -d -o 10001 -g 10001 -m 700 /data /backup
COPY --chmod=755 deploy/backup.sh /usr/local/bin/skinwatch-backup
COPY --from=server /skinwatch-server /usr/local/bin/
COPY --from=web /src/dist /srv/skinwatch
ENV SKINWATCH_DATA_DIR=/data SKINWATCH_ASSETS=/srv/skinwatch SKINWATCH_BIND=0.0.0.0:47800
USER 10001:10001
ENTRYPOINT ["skinwatch-server"]
