# 部署到公网

## 先想清楚：你要部署的是哪一种

| 形态 | 适合 | 数据 | 风险 |
| --- | --- | --- | --- |
| **临时预览**（Cloudflare 隧道） | 给同事看一眼、验收演示 | 本机数据库，公开可写 | 地址随机、临时；任何人都能进来练 |
| **公开演示站**（VPS + Docker + 域名） | 对外展示 | 容器卷里的 SQLite | 需要限流、需要自备域名与服务器 |
| **试点环境**（学校服务器） | 真实师生使用 | 需备份与合规 | 必须 HTTPS、必须签认题包、必须真实身份 |

**这个项目当前的数据里混着抓取的题库和 AI 生成的解析**，对外公开前请先看 `docs/题库来源.md` 的授权说明。

---

## 一、临时预览：Cloudflare 隧道（不需要服务器和域名）

```bash
# 1) 下载 cloudflared（Windows）
curl -L -o cloudflared.exe https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe

# 2) 开着本地服务
npm start

# 3) 另开一个窗口
./cloudflared.exe tunnel --url http://127.0.0.1:5178
```

输出里会出现一个 `https://xxxx-xxxx.trycloudflare.com` 的地址，HTTPS 由 Cloudflare 提供。
**每次重启地址都会变**，且流量会经过 Cloudflare。

公开前务必先做：

```bash
npm run rotate-secrets          # 换掉演示口令（本文档和聊天记录里都出现过），并轮换学生编号 cookie 的签名密钥
# 在 .env 里加 PUBLIC_DEMO=1 后重启
```

> 生产多副本部署时，把 `LEARNER_COOKIE_SECRET` 显式写进各副本的 `.env`（同一值）；否则每个副本会各自从数据库生成，通常也没问题，但如果副本之间不共享数据库就会互相失效。

## 二、正式一点：VPS + Docker + 域名

需要三样东西，缺一不可：

| 前置 | 说明 |
| --- | --- |
| 一台 Linux 服务器 | 1 核 1G 足够；Ubuntu 22.04 / Debian 12 最省事 |
| 一个域名 | A 记录指向服务器 IP，**证书签发需要 80/443 可达** |
| 防火墙 | 放行 80、443；22 用于 SSH |

```bash
# 1) 装 Docker（一次性）
curl -fsSL https://get.docker.com | sh

# 2) 拉代码
git clone <你的仓库> learning-coach && cd learning-coach

# 3) 配置环境变量
cp deploy/.env.production.example .env
vi .env            # 至少填 AI_API_KEY

# 4) 起服务（注意 --env-file 指向仓库根目录，DOMAIN 走命令行）
DOMAIN=coach.example.com \
  docker compose -f deploy/docker-compose.yml --env-file .env up -d --build

# 5) 看状态
docker compose -f deploy/docker-compose.yml ps
curl -s https://coach.example.com/healthz
```

第一次启动时容器会自动 `seed`（容器启动命令里判断 `/data/learning-coach.db` 是否存在），
账号口令写在容器内的 `/data/demo-credentials.txt`，取出来：

```bash
docker compose -f deploy/docker-compose.yml exec app cat /data/demo-credentials.txt
```

### 没有域名时（仅 IP 访问）

Caddy 的站点地址直接用 `:80` 就只走 HTTP、不申请证书：

```bash
DOMAIN=:80 docker compose -f deploy/docker-compose.yml --env-file .env up -d --build
```

**但这样 Cookie 会明文传输**，只适合临时验收，不适合真实试点——试点必须上域名 + HTTPS。

### 已验证的部分

镜像构建前我做过一次等价验证：把 `package.json + src + public + docs` 复制到一个**空目录**
（没有 `.env`、没有 `data/`，与 `.dockerignore` 一致），只通过环境变量配置，然后执行容器里的
启动命令 `seed && server`，结果：

```
healthz: {"ok":true,"mode":"demo","publicDemo":true,...}
课程数 16  publicDemo=True  首页 200
```

也就是说 Dockerfile 里 `COPY` 的那几个目录是齐全的，启动命令也成立。
**未验证的是 Docker 构建本身**——这台开发机上没有装 Docker，也没有 WSL2，装不了。

数据库在 `coach-data` 卷里，备份命令：

```bash
docker compose -f deploy/docker-compose.yml exec app node src/scripts/backup.mjs
docker run --rm -v learning-coach_coach-data:/data -v $PWD:/out alpine \
  tar czf /out/coach-backup.tgz -C /data .
```

## 三、公开演示必须开的开关

`deploy/.env.production.example` 里已经写好：

| 变量 | 作用 |
| --- | --- |
| `PUBLIC_DEMO=1` | 全站按 IP 限流（默认 180 次/分钟），页面提示“数据随时清空” |
| `AI_DAILY_CALLS=600` | 全局模型调用上限，防止被人当免费代理刷额度 |
| `AI_PER_IP_HOURLY=40` | 单个 IP 每小时上限 |
| `HOST=0.0.0.0` | 容器内监听所有网卡（对外仍由 Caddy 暴露） |

**不要**在公开环境里留着 `.env` 的示例口令、也不要公开 `data/demo-credentials.txt`。`data/` 不在 `public/` 下，静态服务读不到，但备份包要单独保管。

## 四、上线检查清单

- [ ] `npm run rotate-secrets` 已执行，旧口令全部失效
- [ ] `PUBLIC_DEMO=1` 已设置，`/healthz` 返回 `publicDemo: true`
- [ ] 域名已解析，`https://` 可访问，HTTP 自动跳转
- [ ] `curl -I https://你的域名/` 看到 HSTS 与 CSP
- [ ] 教师端登录页不再显示账号清单
- [ ] 备份任务已配置（至少每天一次）
- [ ] 题库来源授权已确认，或已下线未授权题库
- [ ] 知道怎么回滚：`docker compose down && 恢复备份`

## 五、这个项目**不适合**直接公开的地方

1. **学术诚信**：把校内作业题、考试题公开到互联网上，老师发现会认为是泄题。
2. **答案准确性**：抓取题库的解析里有一部分是 AI 生成且标注“非官方”，公开后会被当成标准答案引用。
3. **个人数据**：试点模式会记录学生作答，公开部署需要告知同意与删除机制，当前只有最小实现。

要公开，建议只放**手写示例题 + AI 生成题**，把抓取题库下架。
