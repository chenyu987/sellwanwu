# sellwanwu

跨境电商项目。核心是一个**商品总库**：所有能卖的商品（现在是珠宝，以后有家具等）都放在这里，再挑商品组成不同的网站并同步过去（第一个是 Shopify 上的 Aurelle）。

- 数据库：Supabase 项目 `product-master`（表结构在 `supabase/migrations/`），包括商品库和营销帖子
- 图片 / 视频：Cloudflare R2 `sellwanwu-media`，数据库里只存地址
- 管理页面：https://chenyu987.github.io/sellwanwu/ （登录后可以加商品、写帖子、传图片，说明见 [admin/README.md](admin/README.md)）
- 详细说明：[docs/product-master.md](docs/product-master.md)

## 目录

```
supabase/migrations/   数据库表结构和品类属性模板（已应用到线上）
supabase/functions/    Edge Functions（r2-presign：上传图片/视频到 R2）
admin/                 管理页面（React，发布到 GitHub Pages）
supabase/seed/         示例数据
docs/                  说明文档
.env.example           需要的环境变量（真实密钥不要提交）
```
