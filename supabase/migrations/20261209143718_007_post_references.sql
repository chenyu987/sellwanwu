-- =====================================================================
-- 007 写帖子时参考别的帖子
-- 写自己的帖子时，可以把一条或几条帖子（一般是收藏的别人的帖子）并排放在上面看着写。
-- 参考了哪些、什么顺序、哪些折叠着，跟帖子一起保存，下次打开草稿还在。
-- =====================================================================

create table post_references (
  post_id      uuid not null references marketing_posts(id) on delete cascade,   -- 正在写的帖子
  ref_post_id  uuid not null references marketing_posts(id) on delete cascade,   -- 参考的帖子
  sort_order   int not null default 0,
  collapsed    boolean not null default false,                                    -- 折叠起来暂时不看
  created_at   timestamptz not null default now(),
  primary key (post_id, ref_post_id),
  check (post_id <> ref_post_id)
);
create index on post_references(ref_post_id);

alter table post_references enable row level security;
create policy admin_all on post_references for all to authenticated
  using ((select is_admin())) with check ((select is_admin()));
