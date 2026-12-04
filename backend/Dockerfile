FROM node:20-alpine

WORKDIR /app

COPY backend/package*.json ./
RUN npm install

COPY backend/ ./
COPY db/ /db/

ENV DB_DIR=/db
EXPOSE 4000

CMD ["npm", "start"]