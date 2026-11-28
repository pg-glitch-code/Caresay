FROM node:20-alpine AS frontend-builder
WORKDIR /app/frontend
ARG VITE_PUBLIC_BASE_URL=""
ENV VITE_PUBLIC_BASE_URL=$VITE_PUBLIC_BASE_URL
COPY frontend/package.json ./
RUN npm install
COPY frontend/ ./
RUN npm run build

FROM node:20-alpine
WORKDIR /app
COPY backend/package.json ./
RUN npm install --omit=dev
COPY backend/ ./
COPY --from=frontend-builder /app/frontend/dist ./public
EXPOSE 3000
CMD ["node", "server.js"]
