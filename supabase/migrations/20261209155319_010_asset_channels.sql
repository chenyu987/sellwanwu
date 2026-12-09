-- 素材用在哪个平台（小红书 / 朋友圈 …），一张图可以同时用在几个平台；空 = 通用
alter table assets add column channels text[] not null default '{}';
alter table assets add constraint assets_channels_check check (channels <@ array[
  'xiaohongshu','wechat_moments','wechat_official','wechat_channels','douyin','weibo','instagram',
  'tiktok','facebook','pinterest','youtube','x','email','other']::text[]);
create index assets_channels_idx on assets using gin (channels);
comment on column assets.channels is '用在哪些平台（和 marketing_posts.channel 同一套值），空 = 通用';

-- 已有数据：帖子里用到的图跟帖子的平台；成图（小红书 3:4）算小红书
update assets a set channels = s.ch
from (select pa.asset_id, array_agg(distinct p.channel) ch
      from post_assets pa join marketing_posts p on p.id = pa.post_id group by pa.asset_id) s
where s.asset_id = a.id;
update assets set channels = array_append(channels, 'xiaohongshu')
where design is not null and not 'xiaohongshu' = any(channels);

-- 加“电商”（商品图、网站用的图）；商品已经用到的图算电商
alter table assets drop constraint assets_channels_check;
alter table assets add constraint assets_channels_check check (channels <@ array[
  'xiaohongshu','wechat_moments','ecommerce','wechat_official','wechat_channels','douyin','weibo','instagram',
  'tiktok','facebook','pinterest','youtube','x','email','other']::text[]);
comment on column assets.channels is '用途：xiaohongshu 小红书 / wechat_moments 朋友圈 / ecommerce 电商（商品图、网站）等，可多选，空 = 通用';
update assets set channels = array_append(channels, 'ecommerce')
where id in (select asset_id from product_media) and not 'ecommerce' = any(channels);
