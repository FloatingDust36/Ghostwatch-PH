# The API (apps/api) as Render runs it (ADR 0032). Built from the repo root: one uv workspace and
# one lockfile. Secrets come from Render's settings, never from this image (.env is excluded).
FROM python:3.12-slim

# uv, the version this project uses (docs: install uv in Docker by copying its binary).
COPY --from=ghcr.io/astral-sh/uv:0.12.3 /uv /uvx /bin/

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PYTHON=python3.12

WORKDIR /app
COPY pyproject.toml uv.lock .python-version ./
COPY packages/core packages/core
COPY apps/api apps/api
COPY apps/pipeline apps/pipeline
RUN uv sync --frozen --no-dev --package ghostwatch-api

# Render gives the port in $PORT. Inside the container the API listens on every interface, which
# is how Render reaches it; locally it binds 127.0.0.1 (CLAUDE.md). Only Render's proxy reaches the
# container, so its X-Forwarded-For is trusted: each visitor's own address (the spam limits).
EXPOSE 8000
CMD uv run --no-sync --package ghostwatch-api uvicorn ghostwatch_api.app:create_app --factory \
    --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips "*"
