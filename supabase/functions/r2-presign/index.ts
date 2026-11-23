// 给管理页面发一个临时上传地址（10 分钟有效），浏览器直接把文件传到 Cloudflare R2。
// R2 密钥只在这里（Supabase Edge Function secrets），不会出现在网页里。
// 只有 app_admins 里的登录用户能用。
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { AwsClient } from "npm:aws4fetch@1.0.20";
import { crypto as stdCrypto } from "jsr:@std/crypto@1.0.3";

const ACCOUNT_ID = "e2a2c61d0baf2f51efe050f42fb0c616";
const BUCKET = "sellwanwu-media";
const PUBLIC_BASE = "https://pub-01bf8390a3be447a90736ed7d086efe7.r2.dev";
const ENDPOINT = `https://${ACCOUNT_ID}.r2.cloudflarestorage.com`;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// 允许的目录：products/<handle>、posts/<年-月>、library
const FOLDER_RE = /^(products\/[a-z0-9-]{1,80}|posts\/\d{4}-\d{2}|library)$/;

function safeName(name: string) {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) : "";
  const base = (dot > 0 ? name.slice(0, dot) : name)
    .normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return (base || "file") + (ext ? "." + ext : "");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const auth = req.headers.get("Authorization") ?? "";
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: isAdmin, error } = await supabase.rpc("is_admin");
  if (error || isAdmin !== true) return json({ error: "没有权限" }, 403);

  let body: { filename?: string; contentType?: string; folder?: string; action?: string };
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }

  const r2 = new AwsClient({
    accessKeyId: Deno.env.get("R2_ACCESS_KEY_ID")!,
    secretAccessKey: Deno.env.get("R2_SECRET_ACCESS_KEY")!,
    service: "s3",
    region: "auto",
  });

  // 一次性设置：允许浏览器直接往 bucket 上传（CORS）
  if (body.action === "setup_cors") {
    const xml = `<CORSConfiguration><CORSRule>` +
      `<AllowedOrigin>*</AllowedOrigin>` +
      `<AllowedMethod>PUT</AllowedMethod><AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod>` +
      `<AllowedHeader>*</AllowedHeader><ExposeHeader>ETag</ExposeHeader><MaxAgeSeconds>3600</MaxAgeSeconds>` +
      `</CORSRule></CORSConfiguration>`;
    const md5 = await stdCrypto.subtle.digest("MD5", new TextEncoder().encode(xml)).catch(() => null);
    const headers: Record<string, string> = { "Content-Type": "application/xml" };
    if (md5) headers["Content-MD5"] = btoa(String.fromCharCode(...new Uint8Array(md5)));
    const res = await r2.fetch(`${ENDPOINT}/${BUCKET}?cors`, { method: "PUT", headers, body: xml });
    const get = await r2.fetch(`${ENDPOINT}/${BUCKET}?cors`);
    return json({ put: res.status, putBody: await res.text(), get: get.status, getBody: await get.text() });
  }

  // 删除素材时顺便删掉 R2 里的文件
  if (body.action === "delete") {
    const key = (body as { key?: string }).key ?? "";
    if (!/^(products|posts|library)\/[A-Za-z0-9._\/-]+$/.test(key) || key.includes("..")) {
      return json({ error: "key 不合法" }, 400);
    }
    const res = await r2.fetch(`${ENDPOINT}/${BUCKET}/${key}`, { method: "DELETE" });
    return json({ deleted: res.ok, status: res.status });
  }

  const folder = body.folder ?? "library";
  if (!FOLDER_RE.test(folder)) return json({ error: "folder 不合法" }, 400);
  const contentType = body.contentType || "application/octet-stream";
  if (!/^(image|video)\//.test(contentType) && contentType !== "application/pdf" && contentType !== "model/gltf-binary") {
    return json({ error: "只能上传图片、视频、PDF 或 GLB" }, 400);
  }
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const rand = crypto.randomUUID().slice(0, 6);
  const key = `${folder}/${stamp}-${rand}-${safeName(body.filename ?? "file")}`;

  const url = new URL(`${ENDPOINT}/${BUCKET}/${key}`);
  url.searchParams.set("X-Amz-Expires", "600");
  const signed = await r2.sign(new Request(url, { method: "PUT", headers: { "Content-Type": contentType } }), {
    aws: { signQuery: true },
  });

  return json({ uploadUrl: signed.url, key, publicUrl: `${PUBLIC_BASE}/${key}`, contentType });
});
