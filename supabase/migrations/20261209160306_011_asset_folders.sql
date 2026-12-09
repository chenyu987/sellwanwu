-- 素材库栏目（文件夹）可以自己建：assets.channels 里放的是栏目 key，一张图可以在几个栏目里，空 = 通用
create table asset_folders (
  key text primary key check (key ~ '^[a-z0-9_]{1,40}$'),
  name text not null check (length(btrim(name)) between 1 and 40),
  sort_order int not null default 0,
  builtin boolean not null default false, -- 小红书/朋友圈/电商：自动标记靠它们，只能改名不能删
  created_at timestamptz not null default now()
);
alter table asset_folders enable row level security;
create policy admin_all on asset_folders for all using (is_admin()) with check (is_admin());
comment on table asset_folders is '素材库栏目；assets.channels 里存这里的 key';

insert into asset_folders (key, name, sort_order, builtin) values
  ('xiaohongshu', '小红书', 0, true), ('wechat_moments', '朋友圈', 1, true), ('ecommerce', '电商', 2, true);

-- 不再写死允许的值，改成必须是已有栏目；帖子平台（抖音、公众号…）第一次用到时自动建栏目
alter table assets drop constraint assets_channels_check;
comment on column assets.channels is '在哪些素材库栏目里（asset_folders.key），可多选，空 = 通用';

create or replace function assets_check_folders() returns trigger language plpgsql as $$
declare k text; label text;
begin
  new.channels := array(select distinct x from unnest(new.channels) x where x is not null);
  foreach k in array new.channels loop
    if not exists (select 1 from asset_folders where key = k) then
      label := case k when 'wechat_official' then '公众号' when 'wechat_channels' then '视频号' when 'douyin' then '抖音'
        when 'weibo' then '微博' when 'instagram' then 'Instagram' when 'tiktok' then 'TikTok' when 'facebook' then 'Facebook'
        when 'pinterest' then 'Pinterest' when 'youtube' then 'YouTube' when 'x' then 'X' when 'email' then '邮件' when 'other' then '其他' end;
      if label is null then raise exception '没有这个素材栏目：%', k; end if;
      insert into asset_folders (key, name, sort_order) values (k, label, (select coalesce(max(sort_order), 0) + 1 from asset_folders));
    end if;
  end loop;
  return new;
end $$;
create trigger assets_check_folders before insert or update of channels on assets
  for each row execute function assets_check_folders();

-- 删栏目：从所有素材里去掉这个 key（图片本身不删），再删栏目；内置的不能删
create or replace function delete_asset_folder(p_key text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not is_admin() and current_user not in ('service_role', 'postgres') then raise exception '没有权限'; end if;
  if exists (select 1 from asset_folders where key = p_key and builtin) then raise exception '内置栏目不能删，可以改名或隐藏'; end if;
  update assets set channels = array_remove(channels, p_key) where p_key = any(channels);
  get diagnostics n = row_count;
  delete from asset_folders where key = p_key;
  return n;
end $$;
revoke all on function delete_asset_folder(text) from public, anon;
grant execute on function delete_asset_folder(text) to authenticated, service_role;
