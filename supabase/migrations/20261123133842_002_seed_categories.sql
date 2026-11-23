-- =====================================================================
-- 002 品类和属性模板：珠宝、家具（以后加品类就照这个写法）
-- =====================================================================

-- 小工具：按 slug 加品类 / 属性，方便以后手写
create or replace function add_category(p_slug text, p_name text, p_name_zh text,
                                        p_parent_slug text default null, p_shopify_type text default null)
returns uuid language plpgsql set search_path = public as $$
declare cid uuid;
begin
  insert into categories (slug, name, name_zh, parent_id, shopify_product_type)
  values (p_slug, p_name, p_name_zh,
          (select id from categories where slug = p_parent_slug), coalesce(p_shopify_type, p_name))
  on conflict (slug) do update set name = excluded.name, name_zh = excluded.name_zh,
       parent_id = excluded.parent_id, shopify_product_type = excluded.shopify_product_type
  returning id into cid;
  return cid;
end $$;

create or replace function add_attribute(
  p_category_slug text, p_key text, p_label text, p_label_zh text, p_type text,
  p_options jsonb default null, p_unit text default null, p_required boolean default false,
  p_level text default 'product', p_variant_option boolean default false,
  p_min numeric default null, p_max numeric default null, p_filterable boolean default false,
  p_sort int default 0)
returns uuid language plpgsql set search_path = public as $$
declare aid uuid;
begin
  insert into attribute_definitions (category_id, key, label, label_zh, data_type, options, unit,
       required, level, is_variant_option, min_value, max_value, filterable, sort_order)
  values ((select id from categories where slug = p_category_slug), p_key, p_label, p_label_zh, p_type,
          p_options, p_unit, p_required, p_level, p_variant_option, p_min, p_max, p_filterable, p_sort)
  on conflict (category_id, key) do update set label = excluded.label, label_zh = excluded.label_zh,
       data_type = excluded.data_type, options = excluded.options, unit = excluded.unit,
       required = excluded.required, level = excluded.level, is_variant_option = excluded.is_variant_option,
       min_value = excluded.min_value, max_value = excluded.max_value,
       filterable = excluded.filterable, sort_order = excluded.sort_order
  returning id into aid;
  return aid;
end $$;

revoke execute on function add_category(text,text,text,text,text) from public, anon, authenticated;
revoke execute on function add_attribute(text,text,text,text,text,jsonb,text,boolean,text,boolean,numeric,numeric,boolean,int) from public, anon, authenticated;

-- ============================ 珠宝 ============================
select add_category('jewelry',          'Jewelry',          '珠宝');
select add_category('rings',            'Rings',            '戒指',   'jewelry');
select add_category('engagement-rings', 'Engagement Rings', '订婚戒指', 'rings', 'Engagement Ring');
select add_category('wedding-bands',    'Wedding Bands',    '婚戒/对戒', 'rings', 'Wedding Band');
select add_category('earrings',         'Earrings',         '耳饰',   'jewelry');
select add_category('necklaces',        'Necklaces',        '项链/吊坠', 'jewelry', 'Necklace');
select add_category('bracelets',        'Bracelets',        '手链',   'jewelry');

-- 所有珠宝共有
select add_attribute('jewelry','stone_type','Stone','宝石类型','select',
  '["Lab-grown Diamond","Natural Diamond","Moissanite","Gemstone","None"]', null, true, p_filterable=>true, p_sort=>10);
select add_attribute('jewelry','shape','Shape','形状','select',
  '["Round","Oval","Emerald","Pear","Cushion","Radiant","Marquise","Princess","Asscher","Heart","Mixed"]', p_filterable=>true, p_sort=>20);
select add_attribute('jewelry','center_carat','Center Stone Carat','主石克拉','number', null,'ct', p_min=>0, p_max=>50, p_sort=>30);
select add_attribute('jewelry','total_carat','Total Carat Weight','总克拉','number', null,'ct', p_min=>0, p_max=>100, p_filterable=>true, p_sort=>31);
select add_attribute('jewelry','color_grade','Color','颜色等级','select',
  '["D","E","F","G","H","I","J","K"]', p_sort=>40);
select add_attribute('jewelry','clarity','Clarity','净度','select',
  '["FL","IF","VVS1","VVS2","VS1","VS2","SI1","SI2"]', p_sort=>41);
select add_attribute('jewelry','cut_grade','Cut','切工','select',
  '["Ideal","Excellent","Very Good","Good"]', p_sort=>42);
select add_attribute('jewelry','certificate','Certificate','证书','select',
  '["IGI","GIA","GCAL","None"]', p_filterable=>true, p_sort=>50);
select add_attribute('jewelry','metal','Metal','金属','select',
  '["14K White Gold","14K Yellow Gold","14K Rose Gold","18K White Gold","18K Yellow Gold","18K Rose Gold","Platinum","925 Sterling Silver"]',
  null, true, 'variant', true, p_filterable=>true, p_sort=>60);

-- 戒指额外
select add_attribute('rings','ring_size','Ring Size (US)','戒圈 (美码)','select',
  '["3","3.5","4","4.5","5","5.5","6","6.5","7","7.5","8","8.5","9","9.5","10","10.5","11","11.5","12"]',
  null, false, 'variant', true, p_sort=>70);
select add_attribute('rings','setting_style','Setting Style','镶嵌款式','select',
  '["Solitaire","Halo","Hidden Halo","Three Stone","Pavé","Bezel","Cathedral","Eternity","Half Eternity","Plain"]',
  p_filterable=>true, p_sort=>71);
select add_attribute('rings','band_width_mm','Band Width','戒臂宽度','number', null,'mm', p_min=>0.5, p_max=>15, p_sort=>72);

-- 项链 / 手链
select add_attribute('necklaces','chain_length_in','Chain Length','链长','select',
  '["14","16","18","20","22","24"]', 'in', false, 'variant', true, p_sort=>70);
select add_attribute('bracelets','bracelet_length_in','Bracelet Length','手链长度','select',
  '["6","6.5","7","7.5","8"]', 'in', false, 'variant', true, p_sort=>70);
select add_attribute('earrings','earring_back','Back Type','耳堵类型','select',
  '["Push Back","Screw Back","Lever Back","Hoop","Hook"]', p_sort=>70);

-- ============================ 家具 ============================
select add_category('furniture', 'Furniture', '家具');
select add_category('sofas',     'Sofas',     '沙发', 'furniture', 'Sofa');
select add_category('tables',    'Tables',    '桌子', 'furniture', 'Table');
select add_category('chairs',    'Chairs',    '椅子', 'furniture', 'Chair');
select add_category('beds',      'Beds',      '床',   'furniture', 'Bed');
select add_category('storage',   'Storage',   '收纳柜', 'furniture', 'Storage');

-- 所有家具共有
select add_attribute('furniture','width_cm', 'Width', '宽','number', null,'cm', true, p_min=>1, p_max=>1000, p_sort=>10);
select add_attribute('furniture','depth_cm', 'Depth', '深','number', null,'cm', true, p_min=>1, p_max=>1000, p_sort=>11);
select add_attribute('furniture','height_cm','Height','高','number', null,'cm', true, p_min=>1, p_max=>500,  p_sort=>12);
select add_attribute('furniture','weight_kg','Product Weight','产品净重','number', null,'kg', p_min=>0, p_max=>1000, p_sort=>13);
select add_attribute('furniture','max_load_kg','Max Load','承重','number', null,'kg', p_min=>0, p_max=>2000, p_sort=>14);
select add_attribute('furniture','materials','Materials','材质','multi_select',
  '["Solid Wood","Engineered Wood","Plywood","Metal","Glass","Marble","Stone","Fabric","Leather","Faux Leather","Velvet","Boucle","Rattan","Plastic","Foam"]',
  null, true, p_filterable=>true, p_sort=>20);
select add_attribute('furniture','style','Style','风格','select',
  '["Modern","Mid-century","Scandinavian","Japandi","Industrial","Minimalist","Classic","Boho","Wabi-sabi"]', p_filterable=>true, p_sort=>21);
select add_attribute('furniture','assembly_required','Assembly Required','需要组装','boolean', null, null, true, p_sort=>30);
select add_attribute('furniture','packages','Number of Boxes','包裹件数','integer', null, null, p_min=>1, p_max=>20, p_sort=>31);
select add_attribute('furniture','indoor_outdoor','Use','室内/户外','select', '["Indoor","Outdoor","Both"]', p_sort=>32);
-- 颜色是自由文字（每个款颜色名都不一样），作为 Shopify 选项
select add_attribute('furniture','color','Color','颜色','text', null, null, false, 'variant', true, p_filterable=>true, p_sort=>40);

-- 沙发
select add_attribute('sofas','seats','Seats','座位数','integer', null, null, true, p_min=>1, p_max=>12, p_filterable=>true, p_sort=>50);
select add_attribute('sofas','sofa_shape','Configuration','形态','select',
  '["Straight","L-Shape / Sectional","U-Shape","Modular","Loveseat","Chaise"]', p_filterable=>true, p_sort=>51);
select add_attribute('sofas','seat_height_cm','Seat Height','坐高','number', null,'cm', p_min=>10, p_max=>80, p_sort=>52);
select add_attribute('sofas','removable_covers','Removable Covers','可拆洗','boolean', p_sort=>53);
select add_attribute('sofas','sleeper','Sofa Bed','可变沙发床','boolean', p_sort=>54);

-- 桌子
select add_attribute('tables','table_type','Table Type','桌子类型','select',
  '["Dining","Coffee","Side","Console","Desk","Bar"]', null, true, p_filterable=>true, p_sort=>50);
select add_attribute('tables','table_shape','Top Shape','桌面形状','select', '["Rectangle","Round","Oval","Square","Irregular"]', p_sort=>51);
select add_attribute('tables','extendable','Extendable','可伸缩','boolean', p_sort=>52);
select add_attribute('tables','seats_up_to','Seats Up To','可坐人数','integer', null, null, p_min=>1, p_max=>20, p_sort=>53);

-- 椅子
select add_attribute('chairs','chair_type','Chair Type','椅子类型','select',
  '["Dining","Lounge","Office","Bar Stool","Accent","Rocking"]', null, true, p_filterable=>true, p_sort=>50);
select add_attribute('chairs','seat_height_cm','Seat Height','坐高','number', null,'cm', p_min=>10, p_max=>100, p_sort=>51);
select add_attribute('chairs','stackable','Stackable','可叠放','boolean', p_sort=>52);
select add_attribute('chairs','armrests','Armrests','有扶手','boolean', p_sort=>53);

-- 床
select add_attribute('beds','bed_size','Bed Size','床尺寸','select',
  '["Twin","Twin XL","Full","Queen","King","California King"]', null, true, 'variant', true, p_sort=>50);
select add_attribute('beds','storage_drawers','Storage','带储物','boolean', p_sort=>51);
select add_attribute('beds','headboard','Headboard','床头','select', '["None","Upholstered","Wood","Metal","Rattan"]', p_sort=>52);

-- 收纳柜
select add_attribute('storage','storage_type','Storage Type','柜子类型','select',
  '["Sideboard","Bookshelf","Dresser","Nightstand","TV Stand","Wardrobe","Cabinet"]', null, true, p_filterable=>true, p_sort=>50);
select add_attribute('storage','drawers','Drawers','抽屉数','integer', null, null, p_min=>0, p_max=>30, p_sort=>51);
select add_attribute('storage','shelves','Shelves','层板数','integer', null, null, p_min=>0, p_max=>30, p_sort=>52);

-- ============================ 站点 ============================
insert into sites (slug, name, platform, domain, shop_identifier, currency, locale)
values ('aurelle', 'Aurelle', 'shopify', null, 'tveh00-wc.myshopify.com', 'USD', 'en')
on conflict (slug) do nothing;
