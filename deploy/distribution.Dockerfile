FROM oven/bun:1.4.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4
USER 0
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /app/site /data && chown -R 1000:1000 /app /data
WORKDIR /app

LABEL org.opencontainers.image.title="Dyntick" \
      org.opencontainers.image.source="https://github.com/IlCandeDEV/dyntick" \
      org.opencontainers.image.licenses="PolyForm-Noncommercial-1.0.0" \
      org.opencontainers.image.description="Your personal study space, one thing at a time."

COPY --chown=1000:1000 site/ /app/site/
COPY --chown=1000:1000 server.js /app/server.js
ENV DATABASE_PATH=/data/dyntick.sqlite STATIC_DIRECTORY=/app/site PORT=8080
USER 1000
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD bun -e 'if (!(await fetch("http://127.0.0.1:8080/healthz")).ok) process.exit(1)'
ENTRYPOINT ["bun", "--no-install", "/app/server.js"]
