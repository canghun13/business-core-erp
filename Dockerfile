# API 이미지. 저장소 루트를 컨텍스트로 빌드한다: docker build -t erp-api .
# Node 버전은 .nvmrc와 일치시킨다. 이 이미지의 npm이 package.json의 engines를 충족해야 한다.
FROM node:24.21.0-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20 AS base
WORKDIR /app
# npm workspaces 설치에는 모든 워크스페이스의 package.json이 필요하다.
COPY package.json package-lock.json .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/

# --- 빌드: api의 개발 의존성 포함 ---
FROM base AS build
# postinstall(prisma generate)에 필요하다. 생성에는 DB 접속이 필요 없다.
COPY apps/api/prisma.config.ts apps/api/
COPY apps/api/prisma apps/api/prisma
RUN npm ci --workspace=@erp/api --include-workspace-root --no-audit --no-fund
COPY tsconfig.base.json ./
COPY apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/nest-cli.json apps/api/
COPY apps/api/src apps/api/src
RUN npm run build --workspace=@erp/api

# --- 프로덕션 의존성 ---
FROM base AS prod-deps
# prisma CLI와 typescript는 lockfile에 devOptional이라 optional까지 제외해야 빠진다.
# postinstall은 개발 도구(prisma generate)용이므로 실행하지 않는다.
RUN npm ci --workspace=@erp/api --include-workspace-root \
      --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund \
  # web의 react, react-dom이 어느 패키지도 요구하지 않는 채로 남는다.
  && rm -rf node_modules/react node_modules/react-dom \
  && npm cache clean --force

# --- 실행 ---
FROM node:24.21.0-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20 AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    NODE_OPTIONS=--max-old-space-size=384
WORKDIR /app
COPY --from=prod-deps /app ./
COPY --from=build /app/apps/api/dist apps/api/dist
WORKDIR /app/apps/api
USER node
EXPOSE 3000
# npm을 거치지 않고 실행해 종료 신호를 직접 받는다.
CMD ["node", "dist/main.js"]
