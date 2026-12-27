FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 POLLWATCHER_STANDALONE=1
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
ARG NEXT_PUBLIC_ORG_NAME
ARG NEXT_PUBLIC_JURISDICTION
ARG NEXT_PUBLIC_ORG_STATE
ARG NEXT_PUBLIC_ORG_EMAIL
ARG NEXT_PUBLIC_ORG_PHONE
ARG NEXT_PUBLIC_TIME_ZONE
ARG NEXT_PUBLIC_PRECINCT_URL
ARG NEXT_PUBLIC_ELIGIBILITY
RUN mkdir -p public && npm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/drizzle ./drizzle
USER node
EXPOSE 3000
CMD ["node", "server.js"]
