FROM node:22-bookworm-slim AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build -- --outDir /dist --base /

FROM nginx:1.27-alpine
COPY --from=build /dist /usr/share/nginx/html
RUN sed -i 's/listen  *80;/listen 8080;/g; s/listen  *\[::\]:80;/listen [::]:8080;/g' /etc/nginx/conf.d/default.conf \
    && sed -i 's@/var/run/nginx.pid@/tmp/nginx.pid@; s@/run/nginx.pid@/tmp/nginx.pid@' /etc/nginx/nginx.conf \
    && chown -R nginx:nginx /var/cache/nginx /etc/nginx/conf.d
USER nginx
EXPOSE 8080
