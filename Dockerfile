FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node package.json server.mjs core.mjs ./
COPY --chown=node:node public ./public
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 8080
CMD ["node","server.mjs"]
