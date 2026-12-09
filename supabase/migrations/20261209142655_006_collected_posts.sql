-- =====================================================================
-- 006 收藏的别人的帖子放进“帖子”（marketing_posts），不放素材库
-- 005 里给素材库加的 xhs_post 类型撤掉，已存的那条搬过来。
--
-- marketing_posts 新增：
--   origin    'own' 自己的帖子（默认）/ 'collected' 收藏的别人的帖子
--   external  收藏帖子的外部信息：
--     {"note_id":"6ae4…","note_type":"normal",
--      "author":{"nickname":"silvote","user_id":"5dac…","avatar":"https://…"},
--      "share_url":"https://xhslink.com/o/…","edited_at":"…","ip_location":null,"fetched_at":"…"}
-- 收藏帖子用现有字段：channel、title、body、hashtags、published_at（原帖发布时间）、
--   published_url（原帖链接，带 xsec_token，可以重新抓取）、
--   metrics {"likes","saves","comments","shares"}、metrics_updated_at（抓取时间）、status='published'
-- 图片：普通素材（R2 posts/xhs/<note_id>/01.jpg…），用 post_assets 挂在帖子上
-- =====================================================================

alter table marketing_posts add column origin text not null default 'own' check (origin in ('own','collected'));
alter table marketing_posts add column external jsonb not null default '{}'::jsonb check (jsonb_typeof(external) = 'object');
create unique index marketing_posts_external_note on marketing_posts (channel, (external->>'note_id'))
  where origin = 'collected';
create index on marketing_posts(origin);

-- 搬 005 存的小红书帖子
with src as (
  select a.* from assets a where a.kind = 'xhs_post'
), ins as (
  insert into marketing_posts (channel, origin, title, body, hashtags, status, published_at, published_url,
                               metrics, metrics_updated_at, external, created_at)
  select 'xiaohongshu', 'collected', s.title, s.meta->>'body', s.tags, 'published',
         (s.meta->>'published_at')::timestamptz, s.url,
         jsonb_strip_nulls(jsonb_build_object(
           'likes', s.meta->'metrics'->'likes', 'saves', s.meta->'metrics'->'collects',
           'comments', s.meta->'metrics'->'comments', 'shares', s.meta->'metrics'->'shares')),
         (s.meta->>'fetched_at')::timestamptz,
         (s.meta - 'body' - 'metrics' - 'published_at'),
         s.created_at
  from src s
  returning id, external->>'note_id' as note_id
)
insert into post_assets (post_id, asset_id, role, sort_order)
select ins.id, c.id, case when c.sort_order = 0 then 'cover' when c.kind = 'video' then 'video' else 'image' end, c.sort_order
from ins
join src s on s.meta->>'note_id' = ins.note_id
join assets c on c.parent_id = s.id;

update assets set parent_id = null where parent_id is not null;
delete from assets where kind = 'xhs_post';

-- 撤掉 005
drop index assets_xhs_note_id;
alter table assets drop constraint assets_xhs_post_shape;
alter table assets drop column parent_id, drop column sort_order, drop column meta;
alter table assets drop constraint assets_kind_check;
alter table assets add constraint assets_kind_check check (kind in ('image','video','model_3d','document'));

-- 帖子总览加上来源和作者
create or replace view post_overview with (security_invoker = true) as
select mp.id, mp.channel, mp.account, mp.topic, mp.title, mp.status,
       mp.scheduled_at, mp.published_at, mp.published_url, mp.hashtags, mp.metrics,
       (select a.url from post_assets pa join assets a on a.id = pa.asset_id
         where pa.post_id = mp.id order by (pa.role = 'cover') desc, pa.sort_order limit 1) as cover_url,
       (select count(*) from post_assets pa where pa.post_id = mp.id) as asset_count,
       (select array_agg(p.handle order by p.handle) from post_products pp join products p on p.id = pp.product_id
         where pp.post_id = mp.id) as products,
       mp.origin,
       mp.external->'author'->>'nickname' as author
from marketing_posts mp;
