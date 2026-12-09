# sellwanwu

项目说明见 [README.md](README.md) 和 [docs/product-master.md](docs/product-master.md)。

- Supabase 项目 id：`ewromaqbzsurhykjlncc`（`product-master`）。改表结构：在 `supabase/migrations/` 加文件，并用 Supabase MCP `apply_migration` 应用到线上；应用后把文件名的时间戳改成 `list_migrations` 里的版本号。
- 管理页面：`admin/`（React + Vite），本地启动 `cd admin && npm run dev` → http://localhost:5173（`.claude/launch.json` 里叫 `admin`）。线上 https://sellwanwu.lucas-yu-chen.workers.dev（Cloudflare Workers 静态网站，`admin/wrangler.jsonc`）；发布：`cd admin && npm run build && npx wrangler deploy`。每次构建有新版本号（`version.json`），已打开的页面 / 加到主屏幕、Dock 的 App 会提示“有新版本 · 点这里更新”。
- Logo 是“层”（四层菱形，深色/浅色两版，`admin/public/logo*.svg`；`logo.svg` 跟系统深浅色自动换）。改 logo 要重新生成 `apple-touch-icon.png`、`icon-*.png`、`favicon.png`，而且已经加到主屏幕/Dock 的要重新添加。

## 收藏小红书帖子（“把这个存成素材 / 存下来 / 更新这个帖子”）

用户发小红书分享文字或链接，让存成素材、存下来时，直接存，不用再问。收藏的别人的帖子放在**帖子**栏（不是素材库）：

```bash
node tools/save-xhs.mjs "<用户贴的整段分享文字或链接>"
```

- 会抓标题、正文、话题、作者、发布时间、点赞/收藏/评论/分享数和全部图片/视频。帖子存成 `marketing_posts` 一行，`origin = 'collected'`，作者、分享链接、note_id 等放在 `external`；图片传到 R2 `posts/xhs/<note_id>/01.jpg…`，在素材库各一条，用 `post_assets` 挂在帖子上（第一张是封面）。表结构见 `supabase/migrations/*_006_collected_posts.sql`。
- 同一条帖子再存一次只会刷新正文和互动数据；加 `--refresh-media` 重新下载图片；`--tags 滑雪,雪票` 补自己的标签；`--dry` 只抓取不保存。
- 需要仓库根目录 `.env` 里的 `SUPABASE_SERVICE_ROLE_KEY`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`（以及 `.env.example` 里的其它值）。第一次用先 `cd tools && npm install`。
- `.env` 缺密钥时的备用办法：`--dry` 拿到数据和图片地址 → 本地下载图片 → 在已登录的管理页面（内置浏览器）里用页面的登录 token 调 `r2-presign` 拿上传地址 → `curl -X PUT` 上传 → 用 Supabase MCP `execute_sql` 插入（行的字段对应脚本里的 `toPostRow`）。存完提醒用户把密钥补进 `.env`。
- **“更新这个帖子”**：用户贴链接，或说标题、作者时，先用 Supabase MCP 查出这条：`select id, title, published_url, external->>'share_url' from marketing_posts where origin='collected' and (title ilike '%…%' or external->'author'->>'nickname' ilike '%…%' or external->>'note_id' = '…')`，再用它的 `share_url`（不行就用 `published_url`）跑 `node tools/save-xhs.mjs "<链接>"`；图片也要更新时加 `--refresh-media`。这两条链接在帖子详情顶部能看到、能复制。裸的 `xiaohongshu.com/explore/<id>`（没有 xsec_token）会被拦，别用。
- 作者主页（`/user/profile/<id>`）不登录会跳登录页或人机验证：不要绕过验证，也不要反复请求。要抓某个作者的全部帖子，请用户在内置浏览器里登录小红书，再从主页读出帖子链接（带 xsec_token），逐条用脚本存，每条之间停几秒。
- 存完告诉用户：标题、作者、几张图、互动数据，并让用户在帖子栏刷新查看。
- 这些收藏帖子的主要用途是写新帖子时参考文字：写帖子页面上方的“参考帖子”可以并排放一条或多条帖子（表 `post_references`，见 `*_007_post_references.sql`）；收藏帖子详情里的“参考它写新帖子”会打开 `#/posts/new?ref=<id>`。

## MCP 接口和成图

- 远程 MCP 服务器 `supabase/functions/sellwanwu-mcp`（index.ts + xhs.ts），连接方法见 README「让 AI 操作」。口令在 `.env` 的 `SELLWANWU_MCP_TOKEN`，**别打印、别写进代码或提交**；数据库 `mcp_tokens` 只存 sha256。部署时 `verify_jwt: false`。`xhs.ts` 的抓取规则和 `tools/save-xhs.mjs` 要保持一致（两边都改）。
- 小红书话题单独存在 `hashtags`，正文里不留 `#话题`。
- 素材图加字编辑器在 `admin/src/Designer.jsx`（路由 `#/design/<asset id>`），成图存在 assets：`derived_from` = 底图，`design` = 图层 JSON（见 `*_009_asset_designs.sql`）。
- 素材库栏目（文件夹）在表 `asset_folders`（用户可以新建/改名/排序/删除，内置 xiaohongshu / wechat_moments / ecommerce 不能删），图在哪些栏目里存在 `assets.channels`（栏目 key，可多选，空 = 通用；见 `*_010_asset_channels.sql`、`*_011_asset_folders.sql`）。删栏目用 `delete_asset_folder(key)`。新存的素材按场景放进栏目（小红书抓的图 = xiaohongshu）。
