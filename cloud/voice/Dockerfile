FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY server.cjs /app/
USER node
CMD ["node", "server.cjs"]
