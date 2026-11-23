# 商品总库 Product Master

Supabase 项目：**product-master**（免费版，区域 us-west-1，ref `ewromaqbzsurhykjlncc`）
后台：https://supabase.com/dashboard/project/ewromaqbzsurhykjlncc/editor

## 结构一览

| 表 | 存什么 |
|---|---|
| `categories` | 品类树：珠宝 > 戒指 > 订婚戒指；家具 > 沙发 … |
| `attribute_definitions` | 每个品类的属性模板（名字、类型、单位、可选值、是否必填、商品级还是 SKU 级） |
| `products` | 所有商品共有的字段 + `attributes`（JSON，按模板校验） |
| `variants` | SKU：成本（默认 CNY）、零售价（默认 USD）、重量、包装尺寸、SKU 级属性（戒圈、金属、颜色） |
| `media` | 图片/视频地址（文件放 Cloudflare R2，这里只存 URL） |
| `suppliers` | 供应商、是否代发、交期 |
| `product_translations` | 多语言标题/描述 |
| `sites` | 网站/渠道（现在有 Aurelle Shopify） |
| `site_products` / `site_variants` | 哪个商品上哪个站、该站的标题/价格覆盖、Shopify ID、同步状态 |

视图：`product_overview`（总览）、`category_paths`（品类全路径）、`invalid_products`（改了模板后不再合规的旧商品）。

## 不同品类的不同属性怎么处理

1. **属性跟着品类走，子品类自动继承。** 订婚戒指 = 珠宝的属性（宝石、形状、克拉、颜色、净度、证书、金属）+ 戒指的属性（戒圈、镶嵌款式、戒臂宽度）。沙发 = 家具的属性（长宽高、材质、风格、承重、是否组装、包裹件数、颜色）+ 沙发的属性（座位数、形态、坐高、可拆洗、沙发床）。
2. **写入时数据库自动检查**：缺必填、类型不对（数字写成文字）、值不在下拉选项里、填了这个品类没有的属性，都会直接拒绝并说明原因。
3. **商品级 vs SKU 级**：材质、尺寸是整个商品的；戒圈、金属、颜色、床尺寸是每个 SKU 的，会变成 Shopify 的选项（Size / Metal / Color）。
4. **加新品类不用改表**，例如加灯具：

```sql
select add_category('lighting', 'Lighting', '灯具');
select add_category('pendant-lights', 'Pendant Lights', '吊灯', 'lighting');
select add_attribute('lighting', 'wattage', 'Wattage', '功率', 'number', p_unit => 'W', p_min => 0);
select add_attribute('lighting', 'bulb_base', 'Bulb Base', '灯头', 'select', '["E26","E12","GU10","Integrated LED"]');
select add_attribute('lighting', 'voltage', 'Voltage', '电压', 'select', '["110-120V","220-240V","Universal"]', p_required => true);
```

## 文件

- `supabase/migrations/20261123133758_001_schema.sql` 表结构、校验、视图
- `supabase/migrations/20261123133842_002_seed_categories.sql` 珠宝 7 个、家具 6 个品类及属性
- `supabase/seed/sample_products.sql` 两个示例商品（戒指 9 个 SKU、沙发 2 个 SKU），标签 `sample`，可删

两个 migration 已经应用到线上 product-master，版本号和文件名一致，以后可以直接用 Supabase CLI（`supabase db push`）接着加。

## Cloudflare R2（已开通）

- Bucket：`sellwanwu-media`（Standard，北美西部）
- 公开地址：`https://pub-01bf8390a3be447a90736ed7d086efe7.r2.dev`（r2.dev 有限速，正式上线前换成自定义域名）
- S3 接口：`https://e2a2c61d0baf2f51efe050f42fb0c616.r2.cloudflarestorage.com`，region `auto`
- 读写密钥：token `sellwanwu-media-rw`（只能读写这个 bucket），存在 Supabase Edge Function secrets 里：`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`

图片路径约定：`products/<handle>/<序号>.jpg`。`media.url` 存公开地址，`media.storage_key` 存路径。换自定义域名时只要批量替换 `url` 的前缀。

## 下一步

- Shopify 同步：按 `site_products.sync_status = 'pending'` 推送，属性 → metafields（namespace `specs`），SKU 级属性 → 选项，用 `external_id` 做更新。Aurelle 店的 API 目前暂停，恢复后才能实测。
- 把 Aurelle 现有 12 个商品导进来（同样等 API 恢复）。
- 上传工具：把图片传到 R2 并写入 `media` 表。
