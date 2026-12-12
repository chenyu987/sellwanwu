# sellwanwu

跨境电商项目。核心是一个**商品总库**：所有能卖的商品（现在是珠宝，以后有家具等）都放在这里，再挑商品组成不同的网站并同步过去（第一个是 Shopify 上的 Aurelle）。

- 数据库：Supabase 项目 `product-master`（表结构在 `supabase/migrations/`），包括商品库和营销帖子
- 图片 / 视频：Cloudflare R2 `sellwanwu-media`，数据库里只存地址
- 管理页面：https://sellwanwu.lucas-yu-chen.workers.dev/ （登录后可以加商品、写帖子、传图片，说明见 [admin/README.md](admin/README.md)）
- 详细说明：[docs/product-master.md](docs/product-master.md)

## 目录

```
supabase/migrations/   数据库表结构和品类属性模板（已应用到线上）
supabase/functions/    Edge Functions（r2-presign：上传图片/视频到 R2；sellwanwu-mcp：给 AI 用的 MCP 接口）
admin/                 管理页面（React，发布到 Cloudflare：sellwanwu.lucas-yu-chen.workers.dev）
supabase/seed/         示例数据
tools/                 本地脚本（save-xhs.mjs：把小红书帖子存进帖子栏）
docs/                  说明文档
.env.example           需要的环境变量（真实密钥不要提交）
```

## 让 AI 操作（MCP 接口）

`supabase/functions/sellwanwu-mcp` 是一个远程 MCP 服务器，Claude（手机 App、网页、电脑、Claude Code）连上后可以直接：
搜帖子、看帖子、写/改自己的帖子（带参考帖子、配图、商品）、把小红书链接存进帖子栏、搜和改素材、从网址存素材、查商品。
**没有删除功能**，删东西在管理页面里做。

地址：`https://ewromaqbzsurhykjlncc.supabase.co/functions/v1/sellwanwu-mcp?key=<口令>`，口令在本地 `.env` 的 `SELLWANWU_MCP_TOKEN`。

- **Claude 网页 / 手机 App**：claude.ai → 设置 → 连接器（Connectors）→ 添加自定义连接器，名字填 sellwanwu，地址填上面带 `?key=` 的完整地址。网页上加好，手机 App 里也能用。
- **Claude Code**：
  ```bash
  claude mcp add --transport http sellwanwu "https://ewromaqbzsurhykjlncc.supabase.co/functions/v1/sellwanwu-mcp" --header "Authorization: Bearer $SELLWANWU_MCP_TOKEN"
  ```
- 口令只存了 sha256 在表 `mcp_tokens` 里。要作废：`update mcp_tokens set revoked_at = now() where label = '…'`；要新口令：本地生成一串随机字符（至少 32 位），把它的 sha256 插进 `mcp_tokens`。
- 改了函数代码后重新部署（Supabase MCP `deploy_edge_function`，`verify_jwt` 要关掉，函数自己校验口令）。

## 素材库栏目（文件夹）

素材库按栏目分：默认有 **小红书 / 朋友圈 / 电商**，可以点“+ 新建栏目”自己加（如 滑雪、春节活动）。不在任何栏目里的图在“通用”。栏目存在表 `asset_folders`，图在哪些栏目里存在 `assets.channels`（可多选，一张图可以同时在几个栏目里）。
- 每个栏目右边的 ⋯：改名、上移/下移、删除。删除栏目不删图，只在这个栏目的图回到“通用”。三个默认栏目可以改名，不能删（帖子、商品自动归类靠它们）。
- 每栏可以收起，也可以在“显示的栏目”里完全隐藏（记在这台设备上）。
- 把图拖到别的栏目 = 移过去，按住 ⌥ 拖 = 两栏都放，拖到“通用” = 移出原来的栏目；手机上点开图片改“放在哪些栏目”。
- 在某一栏里上传的、帖子里用到的（按帖子的平台）、商品用到的（电商）会自动放进对应栏目。

## 素材图加字（成图）

素材库里点开一张图片 →「加文字做成图」，打开加字编辑器（`#/design/<素材 id>`）：选比例（默认小红书 3:4 1080×1440）、压暗、10 种样式模板，文字可以拖动、改字体/字号/颜色/描边/底色/行距/字距/旋转。
「存进素材库」生成 JPG 存进素材库（标签“成图”，`assets.derived_from` 记底图，`assets.design` 记图层），以后点开还能接着改；「保存」覆盖原图（帖子里用到的会一起更新），「另存一张」存成新的。
手机上「存到手机」弹出系统分享面板，选“存储图像”就进相册，可以直接在小红书里发。
