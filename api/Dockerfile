FROM node:20-slim AS base

RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY prisma ./prisma
RUN npx prisma generate

# Local development: deps + Prisma client only; the source is bind-mounted and run by tsx watch.
FROM base AS dev
EXPOSE 5010
CMD ["npm", "run", "dev"]

FROM base AS production

COPY . .
RUN npm run build && chmod +x docker-entrypoint.sh

EXPOSE 5010
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["npm", "start"]
