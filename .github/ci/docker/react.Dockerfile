FROM node:24-alpine AS build
WORKDIR /workspace
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.30.8-alpine
# Issue #582: 베이스 이미지 안의 Alpine 패키지는 베이스가 다시 게시될 때까지 갱신되지 않는다.
# 빌드할 때 보안 수정이 나온 패키지를 갱신해 수정 가능한 취약점을 줄인다.
RUN apk upgrade --no-cache
COPY --from=build /workspace/dist /usr/share/nginx/html
COPY ci-nginx.conf /etc/nginx/nginx.conf
USER nginx
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
