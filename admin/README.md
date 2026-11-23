# 管理页面

网址（合并并开启 GitHub Pages 之后）：https://chenyu987.github.io/sellwanwu/

在网页上管理商品总库，不用进 Supabase 后台改表：

- **商品**：新建/修改商品，选品类后自动出现这个品类的属性（必填带 *，下拉选项来自属性模板）；SKU 表格可以一键按规格（金属 × 戒圈、颜色…）批量生成；上传或从素材库挑图片并排序；勾选上架到哪个网站。
- **帖子**：写小红书/朋友圈等帖子，状态、计划时间、话题标签、配图（可标封面）、关联商品、浏览点赞数据；“复制文案”一键复制标题+正文+话题。
- **素材库**：所有图片/视频，上传、改标题和标签、看被哪些商品/帖子用到、删除（同时删 R2 文件）。

## 安全

- 仓库是公开的，网页本身也是公开的，但**没登录看不到任何数据**：数据库每张表都开了 RLS，只有 `app_admins` 表里的账号能读写（migration `004_admin_access`）。
- 页面里的 Supabase key 是 publishable key，本来就是给浏览器用的。
- R2 密钥不在网页里：上传时页面向 Edge Function `r2-presign` 要一个 10 分钟有效的临时上传地址，浏览器直接把文件传到 R2。

## 加管理员

1. 在管理页面点“第一次用？注册”，填邮箱和密码，去邮箱点确认链接。
2. 在 [SQL editor](https://supabase.com/dashboard/project/ewromaqbzsurhykjlncc/sql/new) 运行：
   ```sql
   insert into app_admins (user_id) select id from auth.users where email = '你的邮箱';
   ```
3. 刷新页面。

## 本地开发

```bash
cd admin
npm install
npm run dev     # http://localhost:5173
```

改动合并到 `main` 后，GitHub Actions（`.github/workflows/admin-pages.yml`）会自动构建并发布。
