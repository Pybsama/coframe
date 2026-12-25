FROM node:24-slim AS builder
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@11.8.0 --activate
COPY pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm install --frozen-lockfile=false && pnpm build

FROM node:24-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8787
ENV COLLAB_PORT=8788
ENV WEB_DIST_DIR=/app/apps/web/dist
ENV COFRAME_DATA_DIR=/data/rooms
RUN corepack enable && corepack prepare pnpm@11.8.0 --activate
COPY --from=builder /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/apps/server ./apps/server
COPY --from=builder /app/apps/web/dist ./apps/web/dist
VOLUME ["/data"]
EXPOSE 8787 8788
CMD ["node", "apps/server/dist/index.js"]
