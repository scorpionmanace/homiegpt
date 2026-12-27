FROM node:22-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production HOMIEGPT_DATA_DIR=/data
RUN mkdir /data && chown node /data
# The build bundles every library into dist, so there are no packages to copy and little to load on a cold start.
COPY --from=build /app/package.json ./
COPY --from=build /app/dist ./dist
USER node
VOLUME /data
EXPOSE 8787
CMD ["node", "dist/server/cli.js", "--http"]
