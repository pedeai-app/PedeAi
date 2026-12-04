# ---- Builder: instala deps e compila TypeScript ----
FROM node:22-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json .sequelizerc ./
COPY src ./src
RUN npm run build

# ---- Runner: imagem final que roda a app ----
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# So as dependencias de producao: jest, typescript e cia. ficam no builder. O
# sequelize-cli esta em dependencies de proposito, porque o CMD roda as migrations.
COPY package*.json .sequelizerc ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=builder /app/dist ./dist

# Arquivos necessarios para o sequelize-cli rodar migrations/seeds.
COPY config ./config
COPY migrations ./migrations
COPY seeders ./seeders

EXPOSE 3000

# Aplica migrations (idempotente) e sobe o servidor.
CMD ["sh", "-c", "npm run db:migrate && npm start"]
