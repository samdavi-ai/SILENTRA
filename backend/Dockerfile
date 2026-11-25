# Multi-stage production build for SILENTRA Backend
FROM python:3.12-slim AS builder

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir --user -r requirements.txt

FROM python:3.12-slim AS runner

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    libpq5 \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Create unprivileged non-root system group and user (UID 10001)
RUN groupadd -g 10001 silentra && \
    useradd -u 10001 -g silentra -s /bin/bash -m silentra

# Copy installed Python packages to silentra user directory
COPY --from=builder /root/.local /home/silentra/.local
RUN chown -R silentra:silentra /home/silentra/.local

ENV PATH=/home/silentra/.local/bin:$PATH
ENV PYTHONUNBUFFERED=1

COPY --chown=silentra:silentra . .

USER 10001

EXPOSE 8000

HEALTHCHECK --interval=10s --timeout=5s --start-period=5s --retries=3 \
  CMD curl -f http://localhost:8000/api/v1/health || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
