# syntax=docker/dockerfile:1

# ------------------------------------------------------------------ builder
FROM node:22-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Next evaluates route modules at build time; a non-secret, unreachable placeholder
# is only used for compilation. The runtime URL comes from the environment.
RUN DATABASE_URL=postgresql://build:build@127.0.0.1:1/build npx next typegen && \
    DATABASE_URL=postgresql://build:build@127.0.0.1:1/build npm run build
RUN mkdir -p public

# ------------------------------------------------------------------- runner
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/next.config.ts ./next.config.ts
COPY --from=builder /app/drizzle.config.ts ./drizzle.config.ts
COPY --from=builder /app/src ./src
COPY --from=builder /app/tsconfig.json ./tsconfig.json

RUN addgroup -S app && adduser -S app -G app && chown -R app:app /app
USER app
EXPOSE 3000
HEALTHCHECK --interval=20s --timeout=6s --retries=10 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["sh", "-c", "npm run db:push && npx next start -H 0.0.0.0 -p 3000"]
