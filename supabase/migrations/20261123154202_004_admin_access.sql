-- =====================================================================
-- 004 管理页面的登录权限
-- 只有 app_admins 里的账号（登录后）能读写；没登录的人什么都看不到。
-- 后台脚本（service_role）不受影响。
-- 加管理员：先在管理页面注册/登录一次，再在 SQL editor 里跑
--   insert into app_admins (user_id) select id from auth.users where email = '你的邮箱';
-- =====================================================================

create table app_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  note       text,
  created_at timestamptz not null default now()
);
alter table app_admins enable row level security;
-- app_admins 本身不开放给网页读写（只能在后台 / SQL editor 改）

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_admins where user_id = auth.uid());
$$;
revoke execute on function is_admin() from public, anon;
grant execute on function is_admin() to authenticated;

-- 每张表一条：管理员可以读写全部
do $$
declare t text;
begin
  foreach t in array array[
    'categories','attribute_definitions','suppliers','products','variants',
    'product_translations','product_media','sites','site_products','site_variants',
    'assets','marketing_posts','post_assets','post_products']
  loop
    execute format('create policy admin_all on %I for all to authenticated
                    using ((select is_admin())) with check ((select is_admin()))', t);
  end loop;
end $$;
