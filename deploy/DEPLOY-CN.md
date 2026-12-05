# 中国大陆网络运行与部署指南（零代理 / 纯内网可用）

本项目在架构层面已做到**全栈零海外外网依赖**：
- **前端**：零 Google Fonts、零海外 CDN，KaTeX 公式引擎与全部 WOFF2 字体均打包在本地 `public/vendor/katex/`。
- **后端**：零 `npm install` 依赖，直接使用 Node.js 24 内置的 `node:sqlite` 与原生 `node:http`。
- **AI 能力**：未配置任何外部 API 时自动走本地规则判定引擎；内置 **11 家中国大陆直连 AI 供应商**（DeepSeek、通义千问、智谱 GLM、Kimi、豆包、硅基流动、腾讯混元、讯飞星火、MiniMax、零一万物、百川），同时支持本机 **Ollama / LM Studio** 完全离线运行。

---

## 方案一：新电脑全自动开箱（推荐，无需预先装 Node.js）

1. 将发布包解压到任意文件夹（建议不含特殊符号的路径，如 `D:\learning-coach`）。
2. 双击根目录的 **`setup.cmd`**，向导会自动完成：
   - 检测本机是否已有 Node.js 22.5+；若没有，**自动从阿里国内镜像下载免安装便携版 Node.js 24** 解压到项目内 `runtime\node\`（无需管理员权限、不污染系统环境）；
   - 自动初始化本地 SQLite 数据库、17 门课程演示题库与知识点；
   - **自动在桌面创建「学习陪练」无黑框快捷方式**（可选同时开启开机后台静默自启动）；
   - 自动启动服务并打开默认浏览器访问 `http://127.0.0.1:5178/`。
3. 以后直接双击桌面「学习陪练」图标即可使用。

---

## 方案二：宿舍 / 教室局域网共享（手机、平板、室友免外网直连）

双击项目根目录的 **`start-lan.cmd`**，脚本会自动监听 `0.0.0.0:5178` 并打印本机局域网地址（例如 `http://192.168.1.20:5178/`）。
同一 Wi-Fi 或校园网下的手机、平板、电脑直接访问该地址即可，不经过任何境外服务器。

---

## 方案三：国内云服务器 Docker 部署（阿里云 / 腾讯云 / 华为云 / Sealos）

为避免大陆服务器直连 Docker Hub 超时，`deploy/Dockerfile` 支持通过 `NODE_IMAGE` 指定国内镜像源：

```bash
# 使用国内镜像加速源构建镜像（无需科学上网）
docker build \
  --build-arg NODE_IMAGE=m.daocloud.io/docker.io/library/node:24-alpine \
  -f deploy/Dockerfile \
  -t learning-coach:latest .

# 启动容器（数据持久化在宿主机 ./data 目录）
docker run -d --name learning-coach --restart unless-stopped \
  -p 5178:5178 \
  -v "$(pwd)/data:/data" \
  -e APP_MODE=demo \
  -e TRUST_PROXY=1 \
  learning-coach:latest
```

或者使用 `docker compose`：

```bash
NODE_IMAGE=m.daocloud.io/docker.io/library/node:24-alpine \
  docker compose -f deploy/docker-compose.yml up -d --build
```

> 建议在国内云服务器前面挂 Nginx / Caddy（或云厂商自带负载均衡）开启 HTTPS；本项目已支持 `TRUST_PROXY=1` 自动识别反向代理后的 HTTPS Cookie。

---

## 方案四：接入 AI 模型（中国大陆直连推荐）

在学生端顶部点击 **「配置 AI API」**，直接选择标注 **`国内直连`** 的平台即可毫秒级直连：
- **DeepSeek**（`https://api.deepseek.com/v1`，推荐 `deepseek-chat`）
- **硅基流动 SiliconFlow**（`https://api.siliconflow.cn/v1`，聚合大量开源模型）
- **阿里云通义千问 / 智谱 GLM / 月之暗面 Kimi / 火山方舟豆包**
- **本机完全离线**：安装 Ollama 后直接选「Ollama（本机离线）」，地址 `http://127.0.0.1:11434/v1`

如在服务端使用海外官方接口且本机有代理，只需在 `.env` 或启动环境变量中设置：
```bash
NODE_USE_ENV_PROXY=1
HTTPS_PROXY=http://127.0.0.1:7890
```
