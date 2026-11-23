-- =====================================================================
-- 003 共用素材库 + 营销内容
-- 1. assets：所有图片/视频（文件在 R2，这里只存地址），商品和帖子共用
-- 2. media 改名为 product_media，只记“哪个商品用哪个素材、排第几”
-- 3. marketing_posts：一行一条帖子（小红书、朋友圈……），不需要关联商品
-- 4. post_assets / post_products：帖子配图、帖子提到的商品（都是可选）
-- =====================================================================

-- ---------- 素材库 ----------
create table assets (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null default 'image' check (kind in ('image','video','model_3d','document')),
  url         text not null check (url ~ '^https?://'),
  storage_key text unique,          -- R2 对象路径，如 products/<handle>/1.jpg、posts/2026-11/xxx.jpg
  title       text,                 -- 方便自己找，如 "雪票海报 竖版 v2"
  alt         text,
  tags        text[] not null default '{}',
  mime_type   text,
  width       int,
  height      int,
  duration_s  numeric(8,2),         -- 视频时长
  bytes       bigint,
  source      text,                 -- 来源：供应商、Canva、自己拍、AI 生成……
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on assets using gin (tags);
create trigger trg_assets_updated before update on assets
  for each row execute function set_updated_at();

-- 把现有 media 里的文件信息搬到 assets
alter table media add column asset_id uuid references assets(id) on delete restrict;

with moved as (
  insert into assets (kind, url, storage_key, alt, mime_type, width, height, bytes, created_at)
  select distinct on (coalesce(storage_key, url))
         kind, url, storage_key, alt, mime_type, width, height, bytes, created_at
  from media
  order by coalesce(storage_key, url), created_at
  returning id, url, storage_key
)
update media m set asset_id = moved.id
from moved
where coalesce(m.storage_key, m.url) = coalesce(moved.storage_key, moved.url);

alter table media alter column asset_id set not null;
drop view product_overview;  -- 依赖旧列，下面重建
alter table media drop column kind, drop column url, drop column storage_key,
                  drop column mime_type, drop column width, drop column height, drop column bytes;
-- alt 留在 product_media 上：同一张图在不同商品里可以写不同的 alt（空 = 用素材的 alt）
alter table media rename to product_media;
create index on product_media(asset_id);
create unique index on product_media(product_id, asset_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- 素材本身改了（比如换了地址），用到它的商品也要重新同步
create or replace function mark_asset_products_dirty() returns trigger
language plpgsql set search_path = public as $$
begin
  update site_products sp set sync_status = 'pending'
   where sp.sync_status <> 'pending'
     and sp.product_id in (select pm.product_id from product_media pm where pm.asset_id = new.id);
  return null;
end $$;
create trigger trg_assets_dirty after update of url on assets
  for each row execute function mark_asset_products_dirty();

-- 商品总览视图改用新的素材表
create view product_overview with (security_invoker = true) as
select p.id, p.handle, p.title, p.brand, p.status, cp.path as category,
       count(distinct v.id) as variant_count,
       min(v.price) as min_price, max(v.price) as max_price,
       (select a.url from product_media pm join assets a on a.id = pm.asset_id
         where pm.product_id = p.id order by pm.sort_order limit 1) as main_image,
       (select array_agg(s.slug order by s.slug) from site_products sp join sites s on s.id = sp.site_id
         where sp.product_id = p.id and sp.enabled) as sites
from products p
join category_paths cp on cp.id = p.category_id
left join variants v on v.product_id = p.id
group by p.id, cp.path;

-- ---------- 营销内容 ----------
create table marketing_posts (
  id            uuid primary key default gen_random_uuid(),
  channel       text not null check (channel in (
                  'xiaohongshu',      -- 小红书
                  'wechat_moments',   -- 朋友圈
                  'wechat_official',  -- 公众号
                  'wechat_channels',  -- 视频号
                  'douyin',           -- 抖音
                  'weibo',
                  'instagram','tiktok','facebook','pinterest','youtube','x',
                  'email','other')),
  account       text,               -- 用哪个号发，如 "aurelle_official"、"个人号"
  topic         text,               -- 这条是关于什么的，如 "雪票"、"钻戒"（自由填写，方便筛选）
  title         text,
  body          text,               -- 正文
  hashtags      text[] not null default '{}',   -- 不带 #，如 {滑雪,雪票,崇礼}
  language      text not null default 'zh',
  status        text not null default 'draft' check (status in
                  ('idea','draft','ready','scheduled','published','archived')),
  scheduled_at  timestamptz,        -- 计划发布时间
  published_at  timestamptz,        -- 实际发布时间
  published_url text check (published_url is null or published_url ~ '^https?://'),
  metrics       jsonb not null default '{}'::jsonb,  -- {"views":1200,"likes":88,"saves":40,"comments":12,"shares":5}
  metrics_updated_at timestamptz,
  notes         text,               -- 内部备注
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (status <> 'scheduled' or scheduled_at is not null),
  check (jsonb_typeof(metrics) = 'object')
);
create index on marketing_posts(channel, status);
create index on marketing_posts(scheduled_at);
create index on marketing_posts(topic);
create index on marketing_posts using gin (hashtags);
create trigger trg_posts_updated before update on marketing_posts
  for each row execute function set_updated_at();

-- 标记为已发布时，自动补上发布时间
create or replace function posts_fill_published_at() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status = 'published' and new.published_at is null then
    new.published_at := now();
  end if;
  return new;
end $$;
create trigger trg_posts_published_at before insert or update of status on marketing_posts
  for each row execute function posts_fill_published_at();

-- 帖子配图 / 视频
create table post_assets (
  post_id     uuid not null references marketing_posts(id) on delete cascade,
  asset_id    uuid not null references assets(id) on delete restrict,
  role        text not null default 'image' check (role in ('cover','image','video')),
  sort_order  int not null default 0,
  primary key (post_id, asset_id)
);
create index on post_assets(asset_id);

-- 帖子提到的商品（可选，帖子不关联商品也完全可以）
create table post_products (
  post_id     uuid not null references marketing_posts(id) on delete cascade,
  product_id  uuid not null references products(id) on delete cascade,
  primary key (post_id, product_id)
);
create index on post_products(product_id);

-- 帖子总览：封面、图片数、关联商品
create or replace view post_overview with (security_invoker = true) as
select mp.id, mp.channel, mp.account, mp.topic, mp.title, mp.status,
       mp.scheduled_at, mp.published_at, mp.published_url, mp.hashtags, mp.metrics,
       (select a.url from post_assets pa join assets a on a.id = pa.asset_id
         where pa.post_id = mp.id order by (pa.role = 'cover') desc, pa.sort_order limit 1) as cover_url,
       (select count(*) from post_assets pa where pa.post_id = mp.id) as asset_count,
       (select array_agg(p.handle order by p.handle) from post_products pp join products p on p.id = pp.product_id
         where pp.post_id = mp.id) as products
from marketing_posts mp;

alter table assets          enable row level security;
alter table marketing_posts enable row level security;
alter table post_assets     enable row level security;
alter table post_products   enable row level security;
