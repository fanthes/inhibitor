# Inhibitor relay — deploy this anywhere that runs containers
# (Fly.io, Railway, Render, Koyeb, Google Cloud Run, a VPS…)
FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY relay.mjs ./
ENV PORT=8080 HOST=0.0.0.0
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/health || exit 1
CMD ["node", "relay.mjs"]
