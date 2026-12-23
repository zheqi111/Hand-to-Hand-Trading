FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev --include=optional --ignore-scripts && node --input-type=module -e "await import('ws'); await import('@msgpack/msgpack')"
COPY --chown=node:node . .
RUN mkdir -p /var/lib/hand-to-hand && chown node:node /var/lib/hand-to-hand
USER node
RUN node --check public/market.js && node --check public/billing.js && node --check public/customer.js && node --check public/basket-preview.js && node demo/build.mjs --check && node --test signal-desk.test.mjs launch-gates.test.mjs
ENV NODE_ENV=production DATA_DIR=/var/lib/hand-to-hand PORT=5173
EXPOSE 5173
CMD ["node","server.mjs"]
