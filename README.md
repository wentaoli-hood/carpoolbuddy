# CarpoolBuddy 拼车

车主和乘客都能发布行程、互相选择的拼车小站。跑在 Cloudflare 免费套餐上：

| 部分 | 用的服务 |
|---|---|
| 网页 + API | Cloudflare Workers（静态页面放在 `public/`，后端在 `src/`） |
| 数据库 | Cloudflare D1（`carpoolbuddy`） |
| 微信二维码、举报截图 | Cloudflare R2（`carpoolbuddy-uploads`） |
| 登录 | Google OAuth，或邮箱 + 密码 |

## 功能

- **登录**：Google 登录，或者邮箱 + 密码注册（不验证邮箱，方便批量建测试账号）。第一次登录会先跳到「我的资料」，让用户填联系方式。
  - 密码用 PBKDF2-SHA256（10 万次迭代，加盐）保存。
  - 同一个邮箱只能注册一次。如果之后有人用 Google 登录这个邮箱，账号归 Google 登录的人，原来的密码会作废（因为注册时没验证邮箱是谁的）。
  - 密码账号永远不能当管理员，即使邮箱在 `ADMIN_EMAILS` 里。
- **用户资料**：昵称、电话、微信号、微信二维码、一句话介绍。勾选「我有车」后还能填车型、颜色、可载人数、车牌号。
- **发帖**：车主发「找乘客」（空座数不能超过车辆座位数），乘客发「找车」（几个人）。
- **互相选择**：乘客可以申请车主的帖子，车主也可以向乘客的帖子发邀约。发帖人选择「接受」或「婉拒」，申请人可以取消。
- **隐私**：电话、微信、二维码和车牌，只有在双方确认之后才对彼此可见。二维码图片也有权限检查。
- **我的行程**（`#/trips`）：车主发布「找乘客」后就有一条行程；拼车申请被确认后，双方都会多一条行程（乘客找车帖被车主确认也一样）。分「即将出发 / 已结束」，卡片上直接显示同行人的电话、微信、二维码，乘客还能看到车型和车牌。乘客只看得到「同车还有几位乘客」，看不到其他乘客是谁。取消或删除后行程自动消失。
- **信誉分**（`#/credit`）：
  - 每人 3 分。确认拼车后对方临时违约，等行程出发时间过了之后（比如当天车没来，当天出发时间之后就能举报），3 天内可以举报。出发前不能举报，必须写经过并上传 1–4 张截图（短信、微信聊天记录等）。乘客可以举报车主，车主也可以举报乘客；确认后又取消的也能举报。
  - 举报提交后立刻扣被举报人 1 分。被举报人 2 天内可以上传截图申诉，一申诉就恢复。全站顶部会提示有待申诉的举报。
  - 分数扣到 0：账号只能浏览，不能发帖、申请、接受或重新开放帖子，发的帖子也暂时从首页隐藏。
  - 扣分后每 14 天恢复 1 分，所以第一次限制使用就是 14 天。之后每多一次，限制时长和恢复间隔都多一周（14 → 21 → 28 天）。
  - 第 4 次被限制时直接进黑名单，永久只能浏览，直到管理员重置。
  - 信誉分 ≤ 1 或在黑名单里的人，名字旁边会显示 ⚠️。鼠标悬停或手机上点一下，会显示「该用户有多次违约记录」。
  - 分数恢复是读取时计算的，不需要定时任务。规则都在 [`src/credit.js`](src/credit.js)。
  - 有确认过同行人的帖子，出发 3 天内不能删除（可以关闭），以免证据消失。
- **旧帖**：「我的帖子」里可以编辑、关闭、重新开放、删除，也可以「再发一次」（带上原来的内容，改个时间就能重新发布）。
- **城市**：多伦多、渥太华、蒙特利尔、卡尔加里、温哥华。用户在资料里选自己所在的城市，发帖时选出发城市。首页默认显示用户所在城市，切换后会记在当前设备上。要加城市，改 `src/api.js` 里的 `CITIES` 就行。
- **类别与雪场**：帖子有类别，目前只有「⛷ 滑雪」。滑雪帖的目的地从雪场下拉框里选，只列出所选城市 8 小时车程内的加拿大雪场，按车程排序；也可以选「其他雪场」手动填写。城市、类别、雪场数据都在 [`src/catalog.js`](src/catalog.js)，增删只改这一个文件。
- 首页可以按城市、类别、雪场、车主/乘客、出发地、目的地、日期筛选。过期或已关闭的帖子不会出现在首页。
- **中 / 英切换**：右上角的「EN / 中」按钮切换界面语言，记在当前设备上（默认中文）。界面文字写成 `L('中文', 'English')`；服务器返回的中文提示在 [`public/i18n.js`](public/i18n.js) 里翻译，新增提示时记得一起加上。用户自己写的内容不翻译。

## 管理后台

导航栏的「管理」入口（`#/admin`）只对管理员可见。管理员名单放在 Cloudflare 密钥 `ADMIN_EMAILS` 里（Google 邮箱，多个用逗号隔开），不写进代码：

```bash
npx wrangler secret put ADMIN_EMAILS
```

后台功能：
- **总览**：用户、帖子、申请统计；最近 30 天新增趋势；各城市帖子数和热门雪场；D1 / R2 用量
- **用户**：搜索、查看完整资料和发帖/申请记录、强制下线、删除（连同帖子、申请、车辆、登录状态、二维码一起删）、批量删除
- **帖子**：按状态、城市、关键词筛选，删除（连同申请一起删）、批量删除
- **举报**：查看所有举报的经过、截图和申诉内容，可以按「未申诉 / 已申诉」筛选。可以删除（单条或批量），删除还没申诉的举报会把那 1 分还给被举报人。
- **信誉 / 黑名单**：列出分数不满、被限制过或在黑名单里的用户，一键「重置」（恢复 3 分，清除限制次数和黑名单）。在用户详情页可以手动「拉入黑名单」。
- **操作日志**：每次删除、强制下线、拉黑和重置信誉都会记录在 `admin_logs` 表里，保留被删数据的简要信息

删除都是永久删除。万一删错了，可以用 D1 的 Time Travel 把数据库恢复到之前的某个时间点：`npx wrangler d1 time-travel restore carpoolbuddy --timestamp=<ISO 时间>`。

非管理员访问任何 `/api/admin/*` 接口都会得到 404。本地测试账号（`/auth/dev`）只在 localhost 上能当管理员；本地开发时，在 `.dev.vars` 里设置 `ADMIN_EMAILS=admin@dev.local`，然后用 `/auth/dev?name=Admin` 登录。

## 本地开发

```bash
npm install
cp .dev.vars.example .dev.vars        # 本地用的密钥 / 开关
npm run db:migrate:local              # 在本地 D1 里建表
npm run dev                           # http://localhost:8787
```

`.dev.vars` 里设置 `DEV_LOGIN=1` 后，登录页会出现「以 Alice / Bob / Carol 登录」按钮，不用 Google 就能测试多用户流程。这个开关**只在 localhost 生效**，线上不会出现。

> 如果 `npm install` 报 `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`，说明 Node 不认你系统的证书。可以这样处理：
> `security find-certificate -a -p /System/Library/Keychains/SystemRootCertificates.keychain > ~/roots.pem`
> 然后执行 `NODE_EXTRA_CA_CERTS=~/roots.pem npm install --cafile ~/roots.pem`。

## 配置 Google 登录

1. 打开 [Google Cloud Console](https://console.cloud.google.com/)，新建一个项目。
2. 进入 **APIs & Services → OAuth consent screen**：User type 选 **External**，填好应用名称和支持邮箱，scopes 用默认的（email、profile、openid）。测试阶段要把自己加进 Test users；正式开放前点 **Publish app**。
3. 进入 **APIs & Services → Credentials → Create credentials → OAuth client ID**：
   - Application type：**Web application**
   - Authorized redirect URIs 添加这两个：
     - `https://carpoolbuddy.<你的子域>.workers.dev/auth/google/callback`
     - `http://localhost:8787/auth/google/callback`
4. 把得到的 Client ID 和 Client Secret：
   - 填进本地的 `.dev.vars`（`GOOGLE_CLIENT_ID=...`、`GOOGLE_CLIENT_SECRET=...`）
   - 线上用下面「部署」一节里的 `wrangler secret put` 设置

## 部署到 Cloudflare

D1 数据库、R2 存储桶和线上的表都已经建好了（迁移 `0001_init.sql` 已记录为已执行）。

```bash
npx wrangler login                          # 在浏览器里授权一次
npx wrangler secret put GOOGLE_CLIENT_ID     # 粘贴 Client ID
npx wrangler secret put GOOGLE_CLIENT_SECRET # 粘贴 Client Secret
npm run deploy
```

部署后的地址是 `https://carpoolbuddy.<你的子域>.workers.dev`。

以后改了表结构：在 `migrations/` 里新建 `0002_xxx.sql`，然后执行 `npm run db:migrate:remote`。

### 可选：push 到 GitHub 自动部署

在 Cloudflare 后台打开 **Workers & Pages → carpoolbuddy → Settings → Builds → Connect**，选择 GitHub 仓库，Deploy command 填 `npx wrangler deploy`。之后每次 push 到 main 分支都会自动部署。

## 代码结构

```
migrations/                表结构（0001 建表，之后每次改表加一个文件；0005 加了密码、信誉分和 reports 表）
src/index.js               入口：路由、CSRF 来源检查、安全响应头
src/auth.js                Google OAuth、邮箱密码登录、本地开发登录、会话（HttpOnly cookie，库里只存 token 的 SHA-256）
src/credit.js              信誉分规则：扣分、恢复、限制使用、黑名单
src/api.js                 所有 /api 接口：资料、车辆、二维码、帖子、申请、我的行程、信誉分 / 举报 / 申诉
src/util.js                小工具函数
public/                    前端单页应用（原生 JS，不需要构建）
```

## 免费额度（大概）

Workers 每天 10 万次请求；D1 5GB 存储、每天 500 万行读 / 10 万行写；R2 10GB 存储，下载不收流量费。小型拼车站完全够用。
