-- 示例帖子（演示用，可删）：一条不关联商品的小红书雪票帖，一条关联示例戒指的朋友圈帖

insert into assets (kind, url, storage_key, title, tags, source)
values ('image', 'https://pub-01bf8390a3be447a90736ed7d086efe7.r2.dev/posts/sample/ski-cover.jpg',
        'posts/sample/ski-cover.jpg', '示例 雪票封面', '{sample,雪票}', 'Canva');

with p as (
  insert into marketing_posts (channel, account, topic, title, body, hashtags, status, scheduled_at, notes)
  values ('xiaohongshu', '个人号', '雪票', '示例：崇礼雪票攻略',
          '这里写正文……', '{滑雪,雪票,崇礼,sample}', 'scheduled', '2026-12-01 20:00+08', '示例帖子，可删')
  returning id
)
insert into post_assets (post_id, asset_id, role)
select p.id, a.id, 'cover' from p, assets a where a.storage_key = 'posts/sample/ski-cover.jpg';

with p as (
  insert into marketing_posts (channel, topic, title, body, hashtags, status, notes)
  values ('wechat_moments', '钻戒', '示例：椭圆钻戒上新', '这里写朋友圈文案……', '{sample}', 'draft', '示例帖子，可删')
  returning id
)
insert into post_products (post_id, product_id)
select p.id, pr.id from p, products pr where pr.handle = 'sample-oval-solitaire';
