// sellwanwu 的 MCP 接口：让 Claude（手机 App、电脑、Claude Code）直接操作帖子、素材库、商品。
// 协议：MCP Streamable HTTP（只用 POST + JSON 回复，不推送）。
// 身份：地址带 ?key=<口令>，或请求头 Authorization: Bearer <口令>；数据库 mcp_tokens 里只存口令的 sha256。
// 有意不提供删除：删帖子、删素材在管理页面里做。
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { AwsClient } from "npm:aws4fetch@1.0.20";
import { downloadMedia, fetchNote, imageSize, toPostRow } from "./xhs.ts";

const ACCOUNT_ID = "e2a2c61d0baf2f51efe050f42fb0c616";
const BUCKET = "sellwanwu-media";
const PUBLIC_BASE = "https://pub-01bf8390a3be447a90736ed7d086efe7.r2.dev";
const ENDPOINT = `https://${ACCOUNT_ID}.r2.cloudflarestorage.com/${BUCKET}`;
const ADMIN = "https://sellwanwu.lucas-yu-chen.workers.dev/#";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const r2 = new AwsClient({
  accessKeyId: Deno.env.get("R2_ACCESS_KEY_ID")!,
  secretAccessKey: Deno.env.get("R2_SECRET_ACCESS_KEY")!,
  service: "s3",
  region: "auto",
});

// deno-lint-ignore no-explicit-any
type Any = any;
const must = <T>({ data, error }: { data: T; error: Any }): T => {
  if (error) throw new Error(error.message);
  return data;
};
const like = (q: string) => `%${q.replace(/[%,()*\\]/g, " ").trim()}%`;
const snippet = (s?: string | null, n = 120) => (s ? (s.length > n ? s.slice(0, n) + "…" : s) : null);

// ---------------------------------------------------------------- 工具
type Tool = {
  name: string;
  description: string;
  inputSchema: Any;
  annotations?: Any;
  run: (args: Any) => Promise<unknown>;
};

const POST_FIELDS = "id, channel, origin, status, account, topic, title, body, hashtags, language, scheduled_at, published_at, published_url, metrics, metrics_updated_at, notes, external, created_at, updated_at";
const STATUS = ["idea", "draft", "ready", "scheduled", "published", "archived"];
const CHANNELS = ["xiaohongshu", "wechat_moments", "wechat_official", "wechat_channels", "douyin", "weibo", "instagram", "tiktok", "facebook", "pinterest", "youtube", "x", "email", "other"];

async function putR2(key: string, buf: Uint8Array, type: string) {
  const res = await r2.fetch(`${ENDPOINT}/${key}`, { method: "PUT", body: buf, headers: { "Content-Type": type } });
  if (!res.ok) throw new Error(`传到 R2 失败 (${res.status})：${await res.text()}`);
  return `${PUBLIC_BASE}/${key}`;
}

function safeName(name: string) {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) : "";
  const base = (dot > 0 ? name.slice(0, dot) : name).normalize("NFKD").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return (base || "file") + (ext ? "." + ext : "");
}

async function postDetail(id: string) {
  const post = must(await db.from("marketing_posts").select(POST_FIELDS).eq("id", id).maybeSingle());
  if (!post) throw new Error("没有这条帖子：" + id);
  const [assets, refs, prods] = await Promise.all([
    db.from("post_assets").select("role, sort_order, asset:assets(id, kind, url, title, width, height)").eq("post_id", id).order("sort_order"),
    db.from("post_references").select("sort_order, collapsed, ref:marketing_posts!post_references_ref_post_id_fkey(id, title, origin, external)").eq("post_id", id).order("sort_order"),
    db.from("post_products").select("product:products(id, handle, title)").eq("post_id", id),
  ]);
  return {
    ...post,
    author: (post as Any).external?.author?.nickname ?? null,
    assets: must(assets as Any),
    references: (must(refs as Any) as Any[]).map((r) => ({ id: r.ref?.id, title: r.ref?.title, author: r.ref?.external?.author?.nickname ?? null })),
    products: (must(prods as Any) as Any[]).map((p) => p.product),
    admin_url: `${ADMIN}/posts/${id}`,
  };
}

const tools: Tool[] = [
  {
    name: "search_posts",
    description: "搜帖子（自己的和收藏的别人的帖子都在这里）。按标题/正文/话题搜，可按来源、状态、渠道筛选。写新帖子前常用它找收藏的帖子做参考（origin=collected）。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "关键词，搜标题、正文、作者" },
        origin: { type: "string", enum: ["own", "collected"], description: "own=我的帖子，collected=收藏的别人的帖子" },
        status: { type: "string", enum: STATUS },
        channel: { type: "string", enum: CHANNELS },
        hashtag: { type: "string", description: "按话题筛选，不带 #" },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
      },
    },
    annotations: { readOnlyHint: true },
    async run(a) {
      let q = db.from("marketing_posts").select("id, channel, origin, status, account, topic, title, body, hashtags, published_at, scheduled_at, metrics, external, updated_at")
        .order("updated_at", { ascending: false }).limit(a.limit ?? 20);
      if (a.origin) q = q.eq("origin", a.origin);
      if (a.status) q = q.eq("status", a.status);
      if (a.channel) q = q.eq("channel", a.channel);
      if (a.hashtag) q = q.contains("hashtags", [String(a.hashtag).replace(/^#/, "")]);
      if (a.query) q = q.or(`title.ilike.${like(a.query)},body.ilike.${like(a.query)},external->author->>nickname.ilike.${like(a.query)}`);
      const rows = must(await q) as Any[];
      return rows.map((r) => ({
        id: r.id, title: r.title, origin: r.origin, status: r.status, channel: r.channel,
        author: r.external?.author?.nickname ?? r.account ?? null, topic: r.topic,
        hashtags: r.hashtags, metrics: r.metrics, published_at: r.published_at, scheduled_at: r.scheduled_at,
        body_preview: snippet(r.body), admin_url: `${ADMIN}/posts/${r.id}`,
      }));
    },
  },
  {
    name: "get_post",
    description: "看一条帖子的全部内容：正文、话题、状态、互动数据、配图、参考了哪些帖子、提到的商品；收藏的帖子还有作者和原帖链接。",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "帖子 id" } }, required: ["id"] },
    annotations: { readOnlyHint: true },
    run: (a) => postDetail(a.id),
  },
  {
    name: "save_post",
    description: "新建或修改自己的帖子（不给 id 就是新建，默认小红书、草稿）。只改传了的字段。" +
      "reference_post_ids 是写作时并排参考的帖子（会显示在管理页面写帖子页上方）；assets 是配图（第一张 role=cover 当封面）；" +
      "传了 reference_post_ids / assets / product_ids 就整体替换那一项。状态 scheduled 必须带 scheduled_at。",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "要修改的帖子 id；不给就新建" },
        channel: { type: "string", enum: CHANNELS },
        title: { type: "string" },
        body: { type: "string", description: "正文" },
        hashtags: { type: "array", items: { type: "string" }, description: "话题，不带 #" },
        status: { type: "string", enum: STATUS, description: "idea 想法 / draft 草稿 / ready 待发 / scheduled 已排期 / published 已发 / archived 归档" },
        account: { type: "string", description: "用哪个号发" },
        topic: { type: "string", description: "主题，如 雪票、钻戒" },
        scheduled_at: { type: "string", description: "计划发布时间，ISO 8601" },
        published_at: { type: "string", description: "实际发布时间，ISO 8601" },
        published_url: { type: "string" },
        language: { type: "string", enum: ["zh", "en"] },
        notes: { type: "string", description: "内部备注" },
        reference_post_ids: { type: "array", items: { type: "string" } },
        assets: {
          type: "array",
          items: { type: "object", properties: { asset_id: { type: "string" }, role: { type: "string", enum: ["cover", "image", "video"] } }, required: ["asset_id"] },
        },
        product_ids: { type: "array", items: { type: "string" } },
      },
    },
    async run(a) {
      const fields = ["channel", "title", "body", "hashtags", "status", "account", "topic", "scheduled_at", "published_at", "published_url", "language", "notes"];
      const row: Any = Object.fromEntries(fields.filter((f) => a[f] !== undefined).map((f) => [f, a[f] === "" ? null : a[f]]));
      if (row.hashtags) row.hashtags = row.hashtags.map((h: string) => h.replace(/^#/, "").trim()).filter(Boolean);
      if (a.id !== undefined && !/^[0-9a-f-]{36}$/i.test(String(a.id))) throw new Error("id 不对：要改帖子请给完整的帖子 id；要新建就别传 id");
      let id = a.id as string | undefined;
      if (id) {
        if (Object.keys(row).length) must(await db.from("marketing_posts").update(row).eq("id", id).select("id").single());
      } else {
        id = (must(await db.from("marketing_posts").insert({ channel: "xiaohongshu", status: "draft", ...row, origin: "own" }).select("id").single()) as Any).id;
      }
      if (a.reference_post_ids) {
        must(await db.from("post_references").delete().eq("post_id", id));
        const refs = (a.reference_post_ids as string[]).filter((r) => r !== id);
        if (refs.length) must(await db.from("post_references").insert(refs.map((r, i) => ({ post_id: id, ref_post_id: r, sort_order: i }))));
      }
      if (a.assets) {
        must(await db.from("post_assets").delete().eq("post_id", id));
        if (a.assets.length) {
          must(await db.from("post_assets").insert(a.assets.map((x: Any, i: number) => ({
            post_id: id, asset_id: x.asset_id, role: x.role || (i === 0 ? "cover" : "image"), sort_order: i,
          }))));
        }
      }
      { // 用在这个帖子 = 用在这个平台：给帖子的图补上用途
        const post = must(await db.from("marketing_posts").select("channel").eq("id", id).single()) as Any;
        const pas = must(await db.from("post_assets").select("asset:assets(id, channels)").eq("post_id", id)) as Any[];
        for (const { asset } of pas) {
          if (asset && post.channel && !(asset.channels || []).includes(post.channel)) {
            await db.from("assets").update({ channels: [...(asset.channels || []), post.channel] }).eq("id", asset.id);
          }
        }
      }
      if (a.product_ids) {
        must(await db.from("post_products").delete().eq("post_id", id));
        if (a.product_ids.length) must(await db.from("post_products").insert(a.product_ids.map((p: string) => ({ post_id: id, product_id: p }))));
      }
      return { saved: true, created: !a.id, ...(await postDetail(id!)) };
    },
  },
  {
    name: "save_xhs_post",
    description: "把一条小红书帖子存进帖子栏（收藏的别人的帖子）：抓标题、正文、话题、作者、发布时间、点赞收藏评论分享、全部图片/视频（存到 R2）。" +
      "传整段分享文字或链接都行。同一条再存一次 = 更新正文和互动数据；refresh_media=true 时连图片也重新下载。" +
      "要更新已存的帖子，用它的 share_url 或 published_url（带 xsec_token），不要用不带 token 的裸链接。",
    inputSchema: {
      type: "object",
      properties: {
        share_text: { type: "string", description: "小红书分享文字或链接，如 “标题… https://xhslink.com/o/xxx 复制后打开…”" },
        tags: { type: "array", items: { type: "string" }, description: "额外加的话题/标签" },
        refresh_media: { type: "boolean", default: false },
      },
      required: ["share_text"],
    },
    async run(a) {
      const post = await fetchNote(a.share_text);
      const row: Any = toPostRow(post);
      const extra: string[] = a.tags || [];
      const existing = must(await db.from("marketing_posts").select("id, hashtags, external")
        .eq("origin", "collected").eq("channel", "xiaohongshu").eq("external->>note_id", post.note_id).maybeSingle()) as Any;
      let postId: string;
      if (existing) {
        postId = existing.id;
        if (!/xhslink\.com/.test(row.external.share_url || "") && existing.external?.share_url) row.external.share_url = existing.external.share_url;
        row.hashtags = [...new Set([...(existing.hashtags || []), ...row.hashtags, ...extra])];
        must(await db.from("marketing_posts").update(row).eq("id", postId));
        if (!a.refresh_media) return { updated: true, media_refreshed: false, ...(await postDetail(postId)) };
      } else {
        row.hashtags = [...new Set([...row.hashtags, ...extra])];
        postId = (must(await db.from("marketing_posts").insert(row).select("id").single()) as Any).id;
      }

      const source = `小红书 @${post.meta.author.nickname || "?"}`;
      const links: Any[] = [];
      for (const [i, item] of post.media.entries()) {
        const { buf, type } = await downloadMedia(item);
        const key = `posts/xhs/${post.note_id}/${String(i + 1).padStart(2, "0")}.${item.ext}`;
        const url = await putR2(key, buf, type);
        const size = item.kind === "image" ? imageSize(buf) : null;
        const asset = must(await db.from("assets").upsert({
          kind: item.kind, url, storage_key: key, mime_type: type, bytes: buf.length,
          width: size?.width ?? item.width, height: size?.height ?? item.height, duration_s: item.duration_s ?? null,
          title: `${post.title || post.note_id} ${item.kind === "video" ? "视频" : "图" + (i + 1)}`,
          source, tags: ["小红书"], channels: ["xiaohongshu"],
        }, { onConflict: "storage_key" }).select("id").single()) as Any;
        links.push({ post_id: postId, asset_id: asset.id, role: i === 0 ? "cover" : item.kind === "video" ? "video" : "image", sort_order: i });
      }
      const old = must(await db.from("post_assets").select("asset_id, asset:assets(storage_key)").eq("post_id", postId)) as Any[];
      must(await db.from("post_assets").delete().eq("post_id", postId));
      if (links.length) must(await db.from("post_assets").insert(links));
      const keep = new Set(links.map((l) => l.asset_id));
      for (const o of old.filter((o) => !keep.has(o.asset_id))) {
        const { error } = await db.from("assets").delete().eq("id", o.asset_id); // 还被别处用着就留着
        if (!error && o.asset?.storage_key) await r2.fetch(`${ENDPOINT}/${o.asset.storage_key}`, { method: "DELETE" });
      }
      return { [existing ? "updated" : "created"]: true, media_saved: links.length, ...(await postDetail(postId)) };
    },
  },
  {
    name: "search_assets",
    description: "搜素材库（图片/视频，文件在 R2）。按标题/标签/来源搜，可按栏目、标签、类型筛选。" +
      "素材库分栏目（文件夹）：channels 里是栏目 key（内置 xiaohongshu 小红书 / wechat_moments 朋友圈 / ecommerce 电商，用户还会自己建，用 list_asset_folders 看），一张图可以在几个栏目里，空 = 通用。给帖子配图前用它找 asset_id。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        use: { type: "string", description: "只看这个栏目 key 里的（include_general 时也包含通用的），如 xiaohongshu / wechat_moments / ecommerce 或自建栏目的 key" },
        include_general: { type: "boolean", default: true, description: "按栏目筛时是否也包含不在任何栏目里的通用素材" },
        tag: { type: "string", description: "如 帖子背景、成图" },
        kind: { type: "string", enum: ["image", "video", "model_3d", "document"] },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 30 },
      },
    },
    annotations: { readOnlyHint: true },
    async run(a) {
      let q = db.from("assets").select("id, kind, url, title, alt, tags, channels, source, width, height, bytes, created_at, derived_from, product_media(product_id), post_assets(post_id)")
        .order("created_at", { ascending: false }).limit(a.limit ?? 30);
      if (a.kind) q = q.eq("kind", a.kind);
      if (a.tag) q = q.contains("tags", [a.tag]);
      if (a.use) q = a.include_general === false ? q.contains("channels", [a.use]) : q.or(`channels.cs.{${a.use}},channels.eq.{}`);
      if (a.query) q = q.or(`title.ilike.${like(a.query)},source.ilike.${like(a.query)},alt.ilike.${like(a.query)}`);
      return (must(await q) as Any[]).map(({ product_media, post_assets, ...x }) => ({
        ...x, used_by_products: product_media.length, used_by_posts: post_assets.length,
      }));
    },
  },
  {
    name: "update_asset",
    description: "改素材的标题、alt 文字、标签、所在栏目、来源（不改文件本身）。",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" }, title: { type: "string" }, alt: { type: "string" },
        tags: { type: "array", items: { type: "string" }, description: "整体替换标签" },
        channels: { type: "array", items: { type: "string" }, description: "整体替换所在栏目（栏目 key，见 list_asset_folders；可多选，空数组 = 通用）" },
        source: { type: "string" },
      },
      required: ["id"],
    },
    async run(a) {
      const row: Any = Object.fromEntries(["title", "alt", "tags", "channels", "source"].filter((f) => a[f] !== undefined).map((f) => [f, a[f]]));
      return must(await db.from("assets").update(row).eq("id", a.id).select("id, title, alt, tags, channels, source, url").single());
    },
  },
  {
    name: "add_asset_from_url",
    description: "把网上的一张图片/一段视频存进素材库：下载后传到 R2（library/），在素材库建一条。只能存可以合法使用的素材，来源和授权写进 source。",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "图片/视频的直接地址 http(s)" },
        title: { type: "string" },
        alt: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        channels: { type: "array", items: { type: "string" }, description: "放进哪些栏目（栏目 key，见 list_asset_folders），可多选；不给 = 通用" },
        source: { type: "string", description: "来源和授权，如 “Wikimedia Commons CC0 · 作者 · 原图链接”" },
      },
      required: ["url", "title"],
    },
    async run(a) {
      const u = new URL(a.url);
      if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)/.test(u.hostname)) {
        throw new Error("只能存公网上的 http(s) 地址");
      }
      const res = await fetch(u, { headers: { "User-Agent": "sellwanwu-admin/0.1" } });
      if (!res.ok) throw new Error(`下载失败 (${res.status})`);
      const type = (res.headers.get("content-type") || "").split(";")[0].trim();
      if (!/^(image|video)\//.test(type)) throw new Error("不是图片或视频：" + type);
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length > 50e6) throw new Error("文件超过 50 MB");
      const ext = type.split("/")[1].replace("jpeg", "jpg").replace("quicktime", "mov").replace(/[^a-z0-9]/g, "");
      const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
      const key = `library/${stamp}-${crypto.randomUUID().slice(0, 6)}-${safeName((a.title || "file") + "." + ext)}`;
      const url = await putR2(key, buf, type);
      const size = type.startsWith("image/") ? imageSize(buf) : null;
      return must(await db.from("assets").insert({
        kind: type.startsWith("video/") ? "video" : "image", url, storage_key: key, mime_type: type, bytes: buf.length,
        width: size?.width ?? null, height: size?.height ?? null,
        title: a.title, alt: a.alt ?? null, tags: a.tags ?? [], channels: a.channels ?? [], source: a.source ?? a.url,
      }).select("id, title, url, width, height, bytes, tags, channels, source").single());
    },
  },
  {
    name: "list_asset_folders",
    description: "列出素材库的栏目（文件夹）：key、名字、顺序、每个栏目里有几张图。内置 xiaohongshu 小红书 / wechat_moments 朋友圈 / ecommerce 电商，其它是用户自己建的。",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    async run() {
      const [folders, assets] = await Promise.all([
        db.from("asset_folders").select("key, name, sort_order, builtin").order("sort_order"),
        db.from("assets").select("channels"),
      ]);
      const rows = must(assets as Any) as Any[];
      return (must(folders as Any) as Any[]).map((f) => ({ ...f, count: rows.filter((r) => (r.channels || []).includes(f.key)).length }))
        .concat([{ key: null, name: "通用（不在任何栏目里）", count: rows.filter((r) => !(r.channels || []).length).length }]);
    },
  },
  {
    name: "create_asset_folder",
    description: "在素材库新建一个栏目（文件夹），返回它的 key；之后用 update_asset / add_asset_from_url 的 channels 把图放进去。同名栏目已存在就直接返回那个。",
    inputSchema: { type: "object", properties: { name: { type: "string", description: "栏目名，如 滑雪、春节活动" } }, required: ["name"] },
    async run(a) {
      const name = String(a.name || "").trim().slice(0, 40);
      if (!name) throw new Error("栏目名不能为空");
      const found = must(await db.from("asset_folders").select("key, name, sort_order, builtin").eq("name", name).maybeSingle());
      if (found) return { existed: true, ...(found as Any) };
      const max = must(await db.from("asset_folders").select("sort_order").order("sort_order", { ascending: false }).limit(1)) as Any[];
      const key = "f_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      return { created: true, ...(must(await db.from("asset_folders").insert({ key, name, sort_order: (max[0]?.sort_order ?? 0) + 1 }).select("key, name, sort_order, builtin").single()) as Any) };
    },
  },
  {
    name: "search_products",
    description: "查商品总库里的商品（只读）：编号 handle、标题、品类、状态、价格区间、主图、上架的网站。写帖子要关联商品时用它找 product id。",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 100, default: 20 } },
    },
    annotations: { readOnlyHint: true },
    async run(a) {
      let q = db.from("product_overview").select("*").limit(a.limit ?? 20);
      if (a.query) q = q.or(`title.ilike.${like(a.query)},handle.ilike.${like(a.query)},category.ilike.${like(a.query)}`);
      return must(await q);
    },
  },
];

const INSTRUCTIONS = `sellwanwu 跨境电商的营销后台。
- 帖子（marketing_posts）：origin=own 是自己的帖子，origin=collected 是收藏的别人的帖子（主要是小红书），收藏帖子的用途是写新帖子时参考文字。
- 写新帖子：先 search_posts(origin=collected) 找参考，再 save_post 新建（默认草稿），把参考帖子放进 reference_post_ids；用户在管理页面写帖子页上方能并排看到这些参考。
- 用户发小红书链接说“存下来/存成素材/更新这个帖子”时用 save_xhs_post。
- 素材库分栏目（文件夹）：assets.channels 里是栏目 key，内置 xiaohongshu 小红书 / wechat_moments 朋友圈 / ecommerce 电商，用户也会自己建（list_asset_folders 看、create_asset_folder 建），一张图可以在几个栏目里，空 = 通用。给某个平台配图时 search_assets(use=那个栏目) 找 asset_id；save_post 的 assets 第一张当封面，存完会自动把图放进帖子平台的栏目。
- 每次存完把 admin_url 给用户。不能删除东西：要删让用户去管理页面。`;

// ---------------------------------------------------------------- 协议
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, mcp-session-id, mcp-protocol-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function sha256(s: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function authorized(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("key") || (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token || token.length < 32) return false;
  const hash = await sha256(token);
  const { data } = await db.from("mcp_tokens").select("token_hash").eq("token_hash", hash).is("revoked_at", null).maybeSingle();
  if (!data) return false;
  db.from("mcp_tokens").update({ last_used_at: new Date().toISOString() }).eq("token_hash", hash).then(() => {});
  return true;
}

async function handle(msg: Any) {
  const { id, method, params } = msg;
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
  switch (method) {
    case "initialize":
      return ok({
        protocolVersion: params?.protocolVersion || "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "sellwanwu", title: "sellwanwu 营销后台", version: "0.1.0" },
        instructions: INSTRUCTIONS,
      });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: tools.map(({ run: _r, ...t }) => t) });
    case "tools/call": {
      const tool = tools.find((t) => t.name === params?.name);
      if (!tool) return fail(-32602, "没有这个工具：" + params?.name);
      try {
        const result = await tool.run(params?.arguments || {});
        return ok({ content: [{ type: "text", text: JSON.stringify(result, null, 1) }] });
      } catch (e) {
        return ok({ content: [{ type: "text", text: "出错了：" + (e as Error).message }], isError: true });
      }
    }
    default:
      return fail(-32601, "不支持的方法：" + method);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return new Response("POST only", { status: 405, headers: { ...cors, Allow: "POST, OPTIONS" } });
  if (!(await authorized(req))) return json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "口令不对或已失效" } }, 401);

  let body: Any;
  try { body = await req.json(); } catch { return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "bad json" } }, 400); }
  const msgs = Array.isArray(body) ? body : [body];
  const replies = (await Promise.all(msgs.filter((m) => m && m.id !== undefined && m.method).map(handle)));
  if (!replies.length) return new Response(null, { status: 202, headers: cors }); // 只有通知
  return json(Array.isArray(body) ? replies : replies[0]);
});
