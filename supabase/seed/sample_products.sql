-- =====================================================================
-- 003 示例商品（各一个，演示用，可以删）
-- =====================================================================

insert into suppliers (name, country, city, ships_direct, notes)
values ('Sample Jewelry Supplier (Shenzhen)', 'CN', 'Shenzhen', true, '示例，替换成真实供应商'),
       ('Sample Furniture Factory (Foshan)', 'CN', 'Foshan', false, '示例，替换成真实供应商');

-- 珠宝：订婚戒指，SKU = 金属 × 戒圈
insert into products (handle, category_id, title, title_zh, brand, description, status, supplier_id, tags, hs_code, attributes)
values ('sample-oval-solitaire', (select id from categories where slug = 'engagement-rings'),
  'Sample Oval Solitaire Engagement Ring', '示例 椭圆单钻订婚戒', 'Aurelle',
  'A 1.5 ct oval lab-grown diamond on a slim cathedral band.', 'draft',
  (select id from suppliers where name like 'Sample Jewelry%'),
  '{engagement,shape-oval,sample}', '7113.19',
  '{"stone_type":"Lab-grown Diamond","shape":"Oval","center_carat":1.5,"total_carat":1.5,
    "color_grade":"F","clarity":"VS1","cut_grade":"Excellent","certificate":"IGI",
    "setting_style":"Solitaire","band_width_mm":1.8}');

insert into variants (product_id, sku, title, attributes, cost, cost_currency, price, weight_g, sort_order)
select p.id,
       'SMP-OVAL-' || m.code || '-' || replace(s.size, '.', 'H'),
       m.metal || ' / ' || s.size,
       jsonb_build_object('metal', m.metal, 'ring_size', s.size),
       m.cost, 'CNY', m.price, 3.2, m.ord * 100 + s.ord
from products p
cross join (values ('14W','14K White Gold',1800,1490,1),('14Y','14K Yellow Gold',1800,1490,2),('PT','Platinum',2600,1790,3))
     as m(code, metal, cost, price, ord)
cross join (values ('5',1),('6',2),('7',3)) as s(size, ord)
where p.handle = 'sample-oval-solitaire';

-- 家具：三人位沙发，SKU = 颜色
insert into products (handle, category_id, title, title_zh, description, status, supplier_id, tags, hs_code, attributes)
values ('sample-boucle-sofa', (select id from categories where slug = 'sofas'),
  'Sample Boucle 3-Seater Sofa', '示例 泰迪绒三人位沙发',
  'Rounded boucle sofa with a solid-wood frame.', 'draft',
  (select id from suppliers where name like 'Sample Furniture%'),
  '{sofa,sample}', '9401.61',
  '{"width_cm":220,"depth_cm":95,"height_cm":78,"weight_kg":58,"max_load_kg":400,
    "materials":["Solid Wood","Boucle","Foam"],"style":"Japandi","assembly_required":false,
    "packages":2,"indoor_outdoor":"Indoor","seats":3,"sofa_shape":"Straight",
    "seat_height_cm":43,"removable_covers":true,"sleeper":false}');

insert into variants (product_id, sku, title, attributes, cost, price, weight_g,
                      package_length_cm, package_width_cm, package_height_cm, sort_order)
select p.id, 'SMP-BOUCLE-' || c.code, c.color, jsonb_build_object('color', c.color),
       2300, 1299, 65000, 225, 100, 80, c.ord
from products p
cross join (values ('CRM','Cream',1),('OAT','Oatmeal',2)) as c(code, color, ord)
where p.handle = 'sample-boucle-sofa';

-- 图片：文件放 R2，这里只存地址（示例地址，R2 建好后替换）
insert into media (product_id, kind, url, storage_key, alt, sort_order)
select id, 'image', 'https://media.example.com/products/' || handle || '/main.jpg',
       'products/' || handle || '/main.jpg', title, 0
from products where handle in ('sample-oval-solitaire', 'sample-boucle-sofa');

-- 戒指上 Aurelle 站点
insert into site_products (site_id, product_id)
select s.id, p.id from sites s, products p
where s.slug = 'aurelle' and p.handle = 'sample-oval-solitaire';
