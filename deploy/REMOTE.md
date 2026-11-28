# 远程部署手册（给拿到 SSH 的人看）

本文件记录了从开发机把项目部署到 VPS 的完整步骤，供自动化脚本或人工复用。

## 0. 部署密钥（每次部署临时生成，用完即删）

不要在仓库里保存任何私钥。需要远程部署时：

```bash
ssh-keygen -t ed25519 -f ./lc_deploy -N ""
# 把 lc_deploy.pub 的内容加到服务器 ~/.ssh/authorized_keys
# 部署完成后删除 lc_deploy 和 lc_deploy.pub
```

公钥加到服务器：

```bash
mkdir -p ~/.ssh && chmod 700 ~/.ssh
echo '<粘贴公钥内容>' >> ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys
```

## 1. 打包（排除数据与密钥）

```powershell
tar -czf lc-deploy.tgz --exclude data --exclude .env --exclude ".ssh" --exclude node_modules -C D:\工作区4\learning-coach .
```

## 2. 上传并解包

```bash
scp -i lc_deploy -P <端口> lc-deploy.tgz <用户>@<IP>:/tmp/
ssh -i lc_deploy -p <端口> <用户>@<IP> \
  'sudo mkdir -p /opt/learning-coach && sudo tar -xzf /tmp/lc-deploy.tgz -C /opt/learning-coach && sudo chown -R $USER /opt/learning-coach'
```

## 3. 装 Docker（如果没装）

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # 重新登录生效
```

> 若服务器在国内且 `get.docker.com` 慢，可用镜像源，或改用发行版自带的 docker.io 包。

## 4. 配置并启动

```bash
cd /opt/learning-coach/deploy
cp .env.production.example ../.env
vi ../.env                                   # 填 AI_API_KEY
cd /opt/learning-coach
DOMAIN=<你的域名> docker compose -f deploy/docker-compose.yml --env-file .env up -d --build
```

## 5. 验收

```bash
curl -s http://127.0.0.1:5178/healthz || docker compose -f deploy/docker-compose.yml logs --tail 50 app
curl -sI https://<你的域名>/ | head -20
docker compose -f deploy/docker-compose.yml exec app cat /data/demo-credentials.txt
```

验收标准：

- [ ] `https://<域名>/healthz` 返回 `{"ok":true,...}`
- [ ] 首页 200，教师端 `/staff.html` 200
- [ ] 响应头含 `strict-transport-security` 与 `content-security-policy`
- [ ] 教师端登录页**不显示**账号清单（试点模式）
- [ ] `docker compose ps` 两个服务都是 healthy / running

## 6. 回滚与备份

```bash
# 备份数据库
docker run --rm -v learning-coach_coach-data:/data -v $PWD:/out alpine \
  tar czf /out/coach-backup-$(date +%F).tgz -C /data .

# 回滚
docker compose -f deploy/docker-compose.yml down
# 恢复备份到卷，再 up -d
```
