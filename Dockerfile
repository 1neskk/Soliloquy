FROM node:22-alpine AS build

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@12.29.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

FROM node:22-alpine AS runtime

WORKDIR /app

RUN apk add --no-cache sqlite bash

RUN corepack enable && corepack prepare pnpm@12.29.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod

ENV NODE_ENV=production
# Above the app's own limit of 20 MB for a document, so the user gets the app's message.
ENV BODY_SIZE_LIMIT=25M

COPY --from=build /app/build ./build
COPY drizzle ./drizzle
COPY scripts ./scripts

EXPOSE 3000

CMD ["node", "build"]
