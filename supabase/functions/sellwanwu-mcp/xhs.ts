// 小红书帖子抓取（和 tools/save-xhs.mjs 同一套规则）
const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

export type Media = {
  kind: "image" | "video";
  url: string;
  fallback?: string | null;
  ext: string;
  width: number | null;
  height: number | null;
  duration_s?: number | null;
};
export type Note = {
  note_id: string;
  note_url: string;
  title: string | null;
  topics: string[];
  meta: {
    note_id: string;
    note_type: string | null;
    body: string;
    author: { nickname: string | null; user_id: string | null; avatar: string | null };
    published_at: string | null;
    edited_at: string | null;
    ip_location: string | null;
    metrics: { likes: number | null; collects: number | null; comments: number | null; shares: number | null };
    share_url: string;
    fetched_at: string;
  };
  media: Media[];
};

// deno-lint-ignore no-explicit-any
type Any = any;

function pathFromCdnUrl(u?: string | null) {
  if (!u) return null;
  // http://sns-webpic-qc.xhscdn.com/<日期>/<签名>/<路径>!h5_1080jpg  ->  <路径>
  const m = u.match(/^https?:\/\/[^/]+\/\d+\/[0-9a-f]+\/([^!?]+)/);
  return m ? m[1] : null;
}

// 去掉正文里的 #话题（长的先去，免得 #滑雪 把 #滑雪组队 切坏），再整理空白
export function stripTopics(text: string, topics: string[]) {
  let b = text;
  for (const t of [...topics].sort((x, y) => y.length - x.length)) b = b.split("#" + t).join(" ");
  return b.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// "1.2万" -> 12000，"" -> null
function num(x: unknown) {
  if (x == null || x === "") return null;
  const m = String(x).match(/([\d.]+)\s*(万|w)?/i);
  return m ? Math.round(parseFloat(m[1]) * (m[2] ? 1e4 : 1)) : null;
}

export async function fetchNote(text: string): Promise<Note> {
  const link = (text.match(/https?:\/\/[^\s，,]+/) || [])[0];
  if (!link) throw new Error("没找到链接：请给 xhslink.com 或 xiaohongshu.com 的链接（整段分享文字也可以）");
  const res = await fetch(link, { headers: { "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9" }, redirect: "follow" });
  if (!res.ok) throw new Error(`打开链接失败 (${res.status})`);
  const html = await res.text();
  if (/\/(website-login|login)\b/.test(res.url)) {
    throw new Error("小红书要求登录或人机验证，服务器这边抓不了：" + res.url);
  }
  const m = html.match(/window\.__INITIAL_STATE__\s*=\s*(.*?)<\/script>/s);
  if (!m) throw new Error("页面里没有帖子数据（可能要登录、被拦或链接失效）：" + res.url);
  const state: Any = JSON.parse(m[1].replace(/\bundefined\b/g, "null"));

  // 手机版页面和电脑版页面数据放的位置不一样
  let note: Any = state?.noteData?.data?.noteData;
  if (!note?.noteId) {
    const map = state?.note?.noteDetailMap || {};
    note = Object.values(map).map((x: Any) => x?.note).find((n: Any) => n?.noteId);
  }
  if (!note?.noteId) throw new Error("页面里没找到帖子内容（可能被删、仅自己可见或要求登录）：" + res.url);

  const xsec = new URL(res.url).searchParams.get("xsec_token");
  const media: Media[] = [];
  for (const im of note.imageList || []) {
    const fileId = im.fileId || pathFromCdnUrl(im.urlDefault || im.url || im.infoList?.[0]?.url);
    media.push({
      kind: "image",
      width: im.width || null,
      height: im.height || null,
      // 原图是 HEIC，浏览器不一定能显示；要同尺寸的高质量 JPG
      url: fileId ? `https://ci.xiaohongshu.com/${fileId}?imageView2/0/format/jpg/q/95` : (im.urlDefault || im.url),
      fallback: im.urlDefault || im.url,
      ext: "jpg",
    });
  }
  if (note.type === "video" && note.video) {
    const v = note.video;
    const stream = v.media?.stream || {};
    const best = [...(stream.h264 || []), ...(stream.h265 || [])].sort((a: Any, b: Any) => (b.height || 0) - (a.height || 0))[0];
    const key = v.consumer?.originVideoKey;
    const url = best?.masterUrl || (key ? `https://sns-video-bd.xhscdn.com/${key}` : null);
    if (url) {
      media.push({
        kind: "video", url, fallback: best?.backupUrls?.[0], ext: "mp4",
        width: best?.width || null, height: best?.height || null,
        duration_s: v.capa?.duration || (best?.duration ? best.duration / 1000 : null),
      });
    }
  }

  // 正文里的话题写成 #滑雪[话题]#：话题单独放在 hashtags，正文里去掉
  const topics: string[] = (note.tagList || []).map((t: Any) => t.name).filter(Boolean);
  const body = stripTopics((note.desc || "").replace(/\[话题\]#/g, " "), topics);
  const ii = note.interactInfo || {};
  const iso = (t: unknown) => (t ? new Date(Number(t)).toISOString() : null);
  return {
    note_id: note.noteId,
    note_url: `https://www.xiaohongshu.com/explore/${note.noteId}` +
      (xsec ? `?xsec_token=${encodeURIComponent(xsec)}&xsec_source=pc_share` : ""),
    title: note.title || null,
    topics,
    meta: {
      note_id: note.noteId,
      note_type: note.type || null,
      body,
      author: {
        nickname: note.user?.nickName || note.user?.nickname || null,
        user_id: note.user?.userId || null,
        avatar: note.user?.avatar || null,
      },
      published_at: iso(note.time),
      edited_at: iso(note.lastUpdateTime),
      ip_location: note.ipLocation || null,
      metrics: { likes: num(ii.likedCount), collects: num(ii.collectedCount), comments: num(ii.commentCount), shares: num(ii.shareCount) },
      share_url: link,
      fetched_at: new Date().toISOString(),
    },
    media,
  };
}

// 抓到的数据 -> marketing_posts 的一行
export function toPostRow(post: Note) {
  const { body, metrics, published_at, ...external } = post.meta;
  return {
    channel: "xiaohongshu", origin: "collected", status: "published",
    title: post.title, body, hashtags: post.topics, language: "zh",
    published_at, published_url: post.note_url,
    metrics: Object.fromEntries(
      Object.entries({ likes: metrics.likes, saves: metrics.collects, comments: metrics.comments, shares: metrics.shares })
        .filter(([, v]) => v != null),
    ),
    metrics_updated_at: post.meta.fetched_at,
    external: external as Record<string, unknown>,
  };
}

export async function downloadMedia(item: Media) {
  for (const u of [item.url, item.fallback].filter(Boolean) as string[]) {
    const r = await fetch(u, { headers: { "User-Agent": UA, Referer: "https://www.xiaohongshu.com/" } });
    if (r.ok) {
      return {
        buf: new Uint8Array(await r.arrayBuffer()),
        type: r.headers.get("content-type") || (item.kind === "video" ? "video/mp4" : "image/jpeg"),
      };
    }
  }
  throw new Error("下载失败：" + item.url);
}

// JPG / PNG 实际宽高
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  const u16 = (i: number) => (b[i] << 8) | b[i + 1];
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const u32 = (i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
    return { width: u32(16), height: u32(20) };
  }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1], len = u16(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: u16(i + 5), width: u16(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}
