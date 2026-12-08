FROM node:24-bookworm-slim AS build
WORKDIR /finn
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY vite.config.mjs ./
COPY app ./app
COPY shared ./shared
RUN npm run build -- --mode seminar

FROM node:24-bookworm-slim
ENV NODE_ENV=production FINN_SEMINAR_CONTAINER=1
WORKDIR /finn
COPY --from=build /finn/dist ./dist
COPY server/seminar.ts server/http.ts server/static.ts ./server/
COPY shared/campus-invite.ts ./shared/
COPY seminar-data ./seminar-data
USER node
CMD ["node", "server/seminar.ts"]
