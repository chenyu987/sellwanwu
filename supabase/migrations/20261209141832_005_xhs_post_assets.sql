-- =====================================================================
-- 005 素材库新类型：小红书帖子（xhs_post）
-- 收藏别人的小红书帖子当参考素材：一条帖子 = assets 里一行 kind='xhs_post'
--   url        帖子原链接 https://www.xiaohongshu.com/explore/<note_id>
--   title      帖子标题
--   tags       帖子的话题（不带 #）
--   source     "小红书 @作者"
--   meta       其它属性：正文、作者、发布时间、点赞收藏评论分享数……（结构见下）
-- 帖子里的图片/视频各自是一行普通素材（kind='image'/'video'，文件在 R2），
-- 用 parent_id 指向这条帖子，sort_order 是在帖子里的顺序。删帖子时一起删。
--
-- meta 示例：
-- {"note_id":"6ae4…","note_type":"normal","body":"正文…",
--  "author":{"nickname":"silvote","user_id":"5dac…","avatar":"https://…"},
--  "published_at":"2026-10-30T…Z","edited_at":"2026-12-03T…Z",
--  "metrics":{"likes":4,"collects":9,"comments":35,"shares":7},
--  "share_url":"https://xhslink.com/o/…","fetched_at":"2026-12-09T…Z"}
-- =====================================================================

alter table assets drop constraint assets_kind_check;
alter table assets add constraint assets_kind_check
  check (kind in ('image','video','model_3d','document','xhs_post'));

alter table assets add column meta       jsonb not null default '{}'::jsonb check (jsonb_typeof(meta) = 'object');
alter table assets add column parent_id  uuid references assets(id) on delete cascade;
alter table assets add column sort_order int not null default 0;
create index on assets(parent_id);

-- 帖子行没有 R2 文件；只有图片/视频能挂在帖子下面
alter table assets add constraint assets_xhs_post_shape
  check (kind <> 'xhs_post' or (storage_key is null and parent_id is null));

-- 同一条小红书帖子只收一次
create unique index assets_xhs_note_id on assets ((meta->>'note_id')) where kind = 'xhs_post';
