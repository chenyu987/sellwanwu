-- =====================================================================
-- 商品总库 Product Master — 001 schema
-- 通用字段 + 品类属性模板（可继承） + JSONB 属性值（写入时校验）
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- 通用：自动更新 updated_at ----------
create or replace function set_updated_at() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------- 品类（树形） ----------
create table categories (
  id            uuid primary key default gen_random_uuid(),
  parent_id     uuid references categories(id) on delete restrict,
  slug          text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name          text not null,              -- 英文名
  name_zh       text,                       -- 中文名
  shopify_product_type text,                -- 同步到 Shopify 时的 Product type
  sort_order    int  not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on categories(parent_id);
create trigger trg_categories_updated before update on categories
  for each row execute function set_updated_at();

-- 防止品类成环
create or replace function categories_no_cycle() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.parent_id is not null and exists (
    with recursive up as (
      select id, parent_id from categories where id = new.parent_id
      union all
      select c.id, c.parent_id from categories c join up on c.id = up.parent_id
    ) select 1 from up where id = new.id
  ) then
    raise exception 'category % would create a cycle', new.slug;
  end if;
  return new;
end $$;
create trigger trg_categories_no_cycle before insert or update of parent_id on categories
  for each row execute function categories_no_cycle();

-- ---------- 属性模板 ----------
-- data_type:
--   text / number / integer / boolean / date / url
--   select        单选，options 里列可选值
--   multi_select  多选，值是数组，每个都必须在 options 里
-- level:
--   product  属于整个商品（如 家具的材质、钻石的切工）
--   variant  属于每个 SKU（如 戒指尺寸、金属颜色、沙发颜色）
create table attribute_definitions (
  id            uuid primary key default gen_random_uuid(),
  category_id   uuid not null references categories(id) on delete cascade,
  key           text not null check (key ~ '^[a-z][a-z0-9_]*$'),
  label         text not null,
  label_zh      text,
  data_type     text not null check (data_type in
                  ('text','number','integer','boolean','date','url','select','multi_select')),
  level         text not null default 'product' check (level in ('product','variant')),
  unit          text,                        -- 如 cm, kg, ct, mm
  options       jsonb,                       -- select / multi_select 的可选值数组
  min_value     numeric,
  max_value     numeric,
  required      boolean not null default false,
  is_variant_option boolean not null default false, -- 是否作为 Shopify 选项（Size / Color）
  filterable    boolean not null default false,     -- 网站上是否做筛选
  shopify_namespace text not null default 'specs',  -- metafield namespace
  shopify_key   text,                        -- 默认等于 key
  description   text,
  sort_order    int not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (category_id, key),
  check (data_type not in ('select','multi_select')
         or (options is not null and jsonb_typeof(options) = 'array' and jsonb_array_length(options) > 0)),
  check (not is_variant_option or level = 'variant')
);
create trigger trg_attrdef_updated before update on attribute_definitions
  for each row execute function set_updated_at();

-- 品类祖先链（含自己），depth 0 = 自己
create or replace function category_lineage(p_category uuid)
returns table (category_id uuid, depth int)
language sql stable set search_path = public as $$
  with recursive up as (
    select id, parent_id, 0 as depth from categories where id = p_category
    union all
    select c.id, c.parent_id, up.depth + 1 from categories c join up on c.id = up.parent_id
  )
  select id, depth from up;
$$;

-- 某品类实际生效的全部属性（自己的 + 继承的）
create or replace function category_attributes(p_category uuid)
returns setof attribute_definitions
language sql stable set search_path = public as $$
  select d.* from attribute_definitions d
  join category_lineage(p_category) l on l.category_id = d.category_id
  order by l.depth desc, d.sort_order, d.key;
$$;

-- 子品类不能和祖先 / 后代重名定义同一个 key（避免继承冲突）
create or replace function attrdef_no_conflict() returns trigger
language plpgsql set search_path = public as $$
begin
  if exists (
    select 1 from attribute_definitions d
    where d.key = new.key and d.id <> new.id
      and (
        d.category_id in (select category_id from category_lineage(new.category_id))
        or new.category_id in (select category_id from category_lineage(d.category_id))
      )
  ) then
    raise exception 'attribute "%" is already defined on an ancestor or descendant category', new.key;
  end if;
  return new;
end $$;
create trigger trg_attrdef_no_conflict before insert or update on attribute_definitions
  for each row execute function attrdef_no_conflict();

-- ---------- 校验函数：返回错误列表（空数组 = 通过） ----------
create or replace function validate_attributes(p_category uuid, p_level text, p_values jsonb)
returns text[]
language plpgsql stable set search_path = public as $$
declare
  errs text[] := '{}';
  d    attribute_definitions;
  v    jsonb;
  k    text;
  el   jsonb;
begin
  if p_values is null then p_values := '{}'::jsonb; end if;
  if jsonb_typeof(p_values) <> 'object' then
    return array['attributes must be a JSON object'];
  end if;

  -- 不认识的 key
  for k in select jsonb_object_keys(p_values) loop
    if not exists (select 1 from category_attributes(p_category) a
                   where a.key = k and a.level = p_level) then
      errs := errs || format('unknown %s attribute "%s" for this category', p_level, k);
    end if;
  end loop;

  for d in select * from category_attributes(p_category) a where a.level = p_level loop
    v := p_values -> d.key;
    if v is null or v = 'null'::jsonb then
      if d.required then errs := errs || format('"%s" is required', d.key); end if;
      continue;
    end if;

    case d.data_type
      when 'text' then
        if jsonb_typeof(v) <> 'string' then errs := errs || format('"%s" must be text', d.key); end if;
      when 'url' then
        if jsonb_typeof(v) <> 'string' or (v #>> '{}') !~ '^https?://' then
          errs := errs || format('"%s" must be an http(s) URL', d.key); end if;
      when 'date' then
        if jsonb_typeof(v) <> 'string' or (v #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then
          errs := errs || format('"%s" must be a date YYYY-MM-DD', d.key); end if;
      when 'boolean' then
        if jsonb_typeof(v) <> 'boolean' then errs := errs || format('"%s" must be true/false', d.key); end if;
      when 'number', 'integer' then
        if jsonb_typeof(v) <> 'number' then
          errs := errs || format('"%s" must be a number', d.key);
        else
          if d.data_type = 'integer' and (v::text)::numeric <> trunc((v::text)::numeric) then
            errs := errs || format('"%s" must be a whole number', d.key); end if;
          if d.min_value is not null and (v::text)::numeric < d.min_value then
            errs := errs || format('"%s" must be >= %s', d.key, d.min_value); end if;
          if d.max_value is not null and (v::text)::numeric > d.max_value then
            errs := errs || format('"%s" must be <= %s', d.key, d.max_value); end if;
        end if;
      when 'select' then
        if not (d.options @> jsonb_build_array(v)) then
          errs := errs || format('"%s" must be one of %s', d.key, d.options::text); end if;
      when 'multi_select' then
        if jsonb_typeof(v) <> 'array' then
          errs := errs || format('"%s" must be a list', d.key);
        else
          for el in select * from jsonb_array_elements(v) loop
            if not (d.options @> jsonb_build_array(el)) then
              errs := errs || format('"%s": %s is not one of %s', d.key, el::text, d.options::text); end if;
          end loop;
        end if;
    end case;
  end loop;

  return errs;
end $$;

-- ---------- 供应商 ----------
create table suppliers (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  country     text,                 -- ISO 2 位，如 CN
  city        text,
  contact     jsonb not null default '{}'::jsonb,   -- 微信、电话、邮箱等
  ships_direct boolean not null default false,      -- 是否代发（dropship）
  lead_time_days int,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger trg_suppliers_updated before update on suppliers
  for each row execute function set_updated_at();

-- ---------- 商品（通用字段） ----------
create table products (
  id            uuid primary key default gen_random_uuid(),
  handle        text not null unique check (handle ~ '^[a-z0-9-]+$'),  -- 内部唯一名，也是默认 URL
  category_id   uuid not null references categories(id) on delete restrict,
  title         text not null,
  title_zh      text,
  brand         text,
  description   text,              -- 英文主描述（HTML 或纯文本）
  status        text not null default 'draft' check (status in ('draft','active','archived')),
  supplier_id   uuid references suppliers(id) on delete set null,
  supplier_ref  text,              -- 供应商那边的款号 / 链接
  tags          text[] not null default '{}',
  attributes    jsonb  not null default '{}'::jsonb,   -- 品类属性值，按模板校验
  -- 跨境需要的字段
  origin_country text default 'CN',
  hs_code       text,              -- 海关编码
  notes         text,              -- 内部备注
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on products(category_id);
create index on products(supplier_id);
create index on products using gin (attributes);
create index on products using gin (tags);
create trigger trg_products_updated before update on products
  for each row execute function set_updated_at();

-- ---------- SKU / 规格 ----------
create table variants (
  id            uuid primary key default gen_random_uuid(),
  product_id    uuid not null references products(id) on delete cascade,
  sku           text not null unique,
  title         text,              -- 如 "14K White Gold / 6"
  attributes    jsonb not null default '{}'::jsonb,   -- 变体级属性（尺寸、颜色…）
  cost          numeric(12,2),     -- 采购成本
  cost_currency text not null default 'CNY',
  price         numeric(12,2),     -- 基础零售价（各站点可覆盖）
  price_currency text not null default 'USD',
  compare_at_price numeric(12,2),
  weight_g      numeric(10,2),
  -- 包装尺寸（算运费用）
  package_length_cm numeric(8,2),
  package_width_cm  numeric(8,2),
  package_height_cm numeric(8,2),
  barcode       text,
  supplier_sku  text,
  inventory_qty int,               -- null = 不追踪（代发）
  sort_order    int not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on variants(product_id);
create index on variants using gin (attributes);
create trigger trg_variants_updated before update on variants
  for each row execute function set_updated_at();

-- 写入时校验属性
create or replace function products_validate() returns trigger
language plpgsql set search_path = public as $$
declare errs text[];
begin
  errs := validate_attributes(new.category_id, 'product', new.attributes);
  if array_length(errs, 1) > 0 then
    raise exception 'product "%": %', new.handle, array_to_string(errs, '; ')
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger trg_products_validate before insert or update of attributes, category_id on products
  for each row execute function products_validate();

create or replace function variants_validate() returns trigger
language plpgsql set search_path = public as $$
declare errs text[]; cat uuid;
begin
  select category_id into cat from products where id = new.product_id;
  errs := validate_attributes(cat, 'variant', new.attributes);
  if array_length(errs, 1) > 0 then
    raise exception 'variant "%": %', new.sku, array_to_string(errs, '; ')
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger trg_variants_validate before insert or update of attributes, product_id on variants
  for each row execute function variants_validate();

-- ---------- 多语言 ----------
create table product_translations (
  product_id  uuid not null references products(id) on delete cascade,
  locale      text not null,        -- en, zh, fr, de, ja ...
  title       text,
  description text,
  seo_title   text,
  seo_description text,
  primary key (product_id, locale)
);

-- ---------- 媒体（文件在 R2，这里只存地址） ----------
create table media (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references products(id) on delete cascade,
  variant_id  uuid references variants(id) on delete set null,  -- 只属于某个 SKU 的图
  kind        text not null default 'image' check (kind in ('image','video','model_3d','document')),
  url         text not null check (url ~ '^https?://'),
  storage_key text,                 -- R2 里的对象路径，如 products/aurelle-celeste/main.jpg
  alt         text,
  mime_type   text,
  width       int,
  height      int,
  bytes       bigint,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now()
);
create index on media(product_id, sort_order);
create index on media(variant_id);

-- ---------- 站点 / 渠道 ----------
create table sites (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,
  name        text not null,
  platform    text not null check (platform in ('shopify','woocommerce','amazon','tiktok','custom')),
  domain      text,
  shop_identifier text,             -- 如 tveh00-wc.myshopify.com
  currency    text not null default 'USD',
  locale      text not null default 'en',
  price_multiplier numeric(6,3),    -- 可选：站点价 = 基础价 × 系数
  config      jsonb not null default '{}'::jsonb,   -- 不放密钥！密钥放环境变量
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger trg_sites_updated before update on sites
  for each row execute function set_updated_at();

-- 哪个商品上哪个站点，以及站点上的覆盖值和同步状态
create table site_products (
  site_id       uuid not null references sites(id) on delete cascade,
  product_id    uuid not null references products(id) on delete cascade,
  enabled       boolean not null default true,      -- false = 下次同步时在该站下架
  title_override        text,
  description_override  text,
  tags_extra    text[] not null default '{}',
  collections   text[] not null default '{}',       -- 该站的集合 handle
  external_id   text,               -- 如 gid://shopify/Product/123
  external_handle text,
  sync_status   text not null default 'pending' check (sync_status in ('pending','synced','error','skipped')),
  sync_error    text,
  last_synced_at timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (site_id, product_id)
);
create index on site_products(product_id);
create unique index on site_products(site_id, external_id) where external_id is not null;
create trigger trg_site_products_updated before update on site_products
  for each row execute function set_updated_at();

create table site_variants (
  site_id       uuid not null references sites(id) on delete cascade,
  variant_id    uuid not null references variants(id) on delete cascade,
  price         numeric(12,2),      -- 覆盖价，空 = 用基础价（×系数）
  compare_at_price numeric(12,2),
  external_id   text,               -- gid://shopify/ProductVariant/...
  primary key (site_id, variant_id)
);
create index on site_variants(variant_id);

-- 商品改动后，自动把它在各站点标记为待同步
create or replace function mark_product_dirty() returns trigger
language plpgsql set search_path = public as $$
declare pid uuid;
begin
  if tg_table_name = 'products' then
    pid := coalesce(new.id, old.id);
  elsif tg_op = 'DELETE' then
    pid := old.product_id;
  else
    pid := new.product_id;
  end if;
  update site_products set sync_status = 'pending'
   where product_id = pid and sync_status <> 'pending';
  return null;
end $$;
create trigger trg_products_dirty after update on products
  for each row execute function mark_product_dirty();
create trigger trg_variants_dirty after insert or update or delete on variants
  for each row execute function mark_product_dirty();
create trigger trg_media_dirty after insert or update or delete on media
  for each row execute function mark_product_dirty();

-- ---------- 方便看的视图 ----------
-- 品类全路径，如 "Jewelry > Rings > Engagement Rings"
create or replace view category_paths with (security_invoker = true) as
with recursive t as (
  select id, slug, name, name_zh, parent_id, name as path, coalesce(name_zh, name) as path_zh, 0 as depth
  from categories where parent_id is null
  union all
  select c.id, c.slug, c.name, c.name_zh, c.parent_id,
         t.path || ' > ' || c.name, t.path_zh || ' > ' || coalesce(c.name_zh, c.name), t.depth + 1
  from categories c join t on c.parent_id = t.id
)
select * from t;

-- 改了模板后，找出不再符合模板的旧商品
create or replace view invalid_products with (security_invoker = true) as
select p.id, p.handle, 'product' as level, validate_attributes(p.category_id, 'product', p.attributes) as errors
from products p
where array_length(validate_attributes(p.category_id, 'product', p.attributes), 1) > 0
union all
select v.product_id, v.sku, 'variant', validate_attributes(p.category_id, 'variant', v.attributes)
from variants v join products p on p.id = v.product_id
where array_length(validate_attributes(p.category_id, 'variant', v.attributes), 1) > 0;

-- 商品总览：品类路径、SKU 数、价格区间、主图、上了哪些站
create or replace view product_overview with (security_invoker = true) as
select p.id, p.handle, p.title, p.brand, p.status, cp.path as category,
       count(distinct v.id) as variant_count,
       min(v.price) as min_price, max(v.price) as max_price,
       (select m.url from media m where m.product_id = p.id order by m.sort_order limit 1) as main_image,
       (select array_agg(s.slug order by s.slug) from site_products sp join sites s on s.id = sp.site_id
         where sp.product_id = p.id and sp.enabled) as sites
from products p
join category_paths cp on cp.id = p.category_id
left join variants v on v.product_id = p.id
group by p.id, cp.path;

-- ---------- 安全：开启 RLS，不开放公开访问 ----------
-- 只有 service_role（后台脚本 / 同步程序）和 Supabase 后台能读写。
-- 以后要做公开的网站前台读取，再单独加只读 policy。
alter table categories            enable row level security;
alter table attribute_definitions enable row level security;
alter table suppliers             enable row level security;
alter table products              enable row level security;
alter table variants              enable row level security;
alter table product_translations  enable row level security;
alter table media                 enable row level security;
alter table sites                 enable row level security;
alter table site_products         enable row level security;
alter table site_variants         enable row level security;
