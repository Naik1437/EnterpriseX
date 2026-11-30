FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS dependencies
WORKDIR /erp
COPY package*.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
FROM dependencies AS api
COPY apps/api apps/api
COPY scripts/worker-smoke.mjs scripts/
RUN npm run generate
USER node
CMD ["node","--import","tsx","apps/api/src/server.ts"]
FROM dependencies AS web
COPY apps/web apps/web
ARG ERP_API_ORIGIN=http://api:4008
ENV ERP_API_ORIGIN=$ERP_API_ORIGIN NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w @enterprisex/web
USER node
CMD ["npm","start","-w","@enterprisex/web"]
