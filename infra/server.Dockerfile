# Game server image. Build from the repository root:
#   docker compose build server

FROM node:22-alpine

WORKDIR /app

# Workspace manifests first, so a dependency install is only redone when a
# package.json actually changes.
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/

# devDependencies are NOT omitted: the server runs from TypeScript via tsx, and
# Prisma's client is generated as TypeScript too. See the note in src/db.ts for
# when this is worth replacing with a real build step.
RUN npm ci --ignore-scripts \
    && npm install-scripts approve prisma @prisma/engines esbuild || true

COPY packages/shared ./packages/shared
COPY apps/server ./apps/server

RUN npm run --workspace=@party/server exec -- prisma generate || \
    (cd apps/server && npx prisma generate)

ENV NODE_ENV=production
EXPOSE 4000

# Migrations are applied on boot so a fresh VPS needs no manual step. This is
# safe for a single instance; with several, run `db:deploy` once out of band
# instead so two containers do not race the migration lock.
CMD ["sh", "-c", "cd apps/server && npx prisma migrate deploy && npx tsx src/main.ts"]
