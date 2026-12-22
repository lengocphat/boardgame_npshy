# Next.js image. Build from the repository root:
#   docker compose build web

FROM node:22-alpine AS build

WORKDIR /app

# NEXT_PUBLIC_* values are inlined into the client bundle at build time, so they
# are build args rather than runtime env. Changing the public URL means
# rebuilding this image, not just restarting it.
ARG NEXT_PUBLIC_SERVER_URL
ARG NEXT_PUBLIC_SITE_URL
ENV NEXT_PUBLIC_SERVER_URL=$NEXT_PUBLIC_SERVER_URL
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/web/package.json ./apps/web/
COPY apps/server/package.json ./apps/server/

RUN npm ci --ignore-scripts

COPY packages/shared ./packages/shared
COPY apps/web ./apps/web

# next.config.ts reads ../../.env, which is absent in the image; the ?? fallbacks
# there plus the build args above cover it.
RUN npm run build --workspace=@party/web

ENV NODE_ENV=production
EXPOSE 3000

CMD ["npm", "run", "start", "--workspace=@party/web"]
