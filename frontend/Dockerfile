# Multi-stage production build for SILENTRA Frontend (SPA + Unprivileged NGINX)
FROM node:22-alpine AS builder

WORKDIR /app

# Copy package manifests first for optimal Docker layer caching
COPY package*.json ./
RUN npm ci

# Copy source and build static bundle
COPY . .
RUN npm run build

# Stage 2: Unprivileged NGINX Alpine Runner
FROM nginxinc/nginx-unprivileged:alpine AS runner

# Copy compiled static assets from builder
COPY --from=builder /app/dist /usr/share/nginx/html

# Copy production NGINX reverse-proxy and SPA routing configuration
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Unprivileged NGINX runs as UID 101 (nginx) and listens on port 8080
EXPOSE 8080

HEALTHCHECK --interval=10s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://localhost:8080/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
