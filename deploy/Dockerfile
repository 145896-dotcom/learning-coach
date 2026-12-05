# 单文件镜像：node 24 自带 node:sqlite，不需要任何 npm 依赖
# 中国大陆服务器构建时可传国内镜像源，例如：
#   docker build --build-arg NODE_IMAGE=m.daocloud.io/docker.io/library/node:24-alpine -f deploy/Dockerfile -t learning-coach .
ARG NODE_IMAGE=node:24-alpine
FROM ${NODE_IMAGE}

WORKDIR /app

# 只复制运行所需内容（data/ 通过挂载持久化，不进镜像）
COPY package.json ./
COPY src ./src
COPY public ./public
COPY docs ./docs

ENV NODE_ENV=production
ENV PORT=5178
ENV HOST=0.0.0.0
ENV DATA_DIR=/data
ENV APP_MODE=demo
ENV TRUST_PROXY=1

RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 5178

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD wget -qO- "http://127.0.0.1:${PORT:-5178}/healthz" || exit 1

# 首次启动自动初始化演示数据与知识点，之后直接起服务
CMD ["sh", "-c", "mkdir -p \"${DATA_DIR:-/data}\" && if [ ! -f \"${DATA_DIR:-/data}/learning-coach.db\" ]; then node src/scripts/seed.mjs && node src/scripts/seed-kcs.mjs; fi && exec node src/server.mjs"]
