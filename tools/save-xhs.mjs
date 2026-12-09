#!/usr/bin/env node
// 把一条小红书帖子存进“帖子”栏（收藏的别人的帖子）：
//   1. 打开分享链接，读出标题、正文、话题、作者、发布时间、点赞/收藏/评论/分享数、图片/视频
//   2. 图片/视频下载后传到 R2：posts/xhs/<note_id>/01.jpg …，在素材库各建一条
//   3. marketing_posts 里建一行 origin='collected'，图片用 post_assets 挂上（第一张是封面）
//
// 用法（在仓库根目录）：
//   node tools/save-xhs.mjs "<分享文字或链接>"          存进帖子栏（已存过则只刷新正文和互动数据）
//   node tools/save-xhs.mjs "<链接>" --refresh-media    已存过也重新下载图片
//   node tools/save-xhs.mjs "<链接>" --dry              只抓取打印，不上传不写库
//   更新已存的帖子：用素材库里显示的“分享链接”或“原帖链接”（带 xsec_token）再跑一次即可；
//   不带 xsec_token 的 xiaohongshu.com/explore/<id> 裸链接会被小红书拦
//   加 --tags 滑雪,雪票 给帖子补自己的标签
//
// 需要仓库根目录 .env 里的：SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY、
//   R2_ACCOUNT_ID、R2_BUCKET、R2_PUBLIC_BASE_URL、R2_ACCESS_KEY_ID、R2_SECRET_ACCESS_KEY（--dry 不需要）

import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadEnv() {
  const env = { ...process.env }
  const f = join(root, '.env')
  if (existsSync(f)) {
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*([^#\n]*?)\s*(#.*)?$/)
      if (m && m[2] && !env[m[1]]) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
    }
  }
  return env
}

function parseArgs(argv) {
  const out = { flags: new Set(), tags: [], text: '' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--tags') out.tags = (argv[++i] || '').split(/[,，\s#]+/).filter(Boolean)
    else if (a.startsWith('--')) out.flags.add(a.slice(2))
    else out.text += ' ' + a
  }
  return out
}

// ---------- 抓取 ----------
export async function fetchNote(text) {
  const link = (text.match(/https?:\/\/[^\s，,]+/) || [])[0]
  if (!link) throw new Error('没找到链接：请贴 xhslink.com 或 xiaohongshu.com 的链接')
  const res = await fetch(link, { headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' }, redirect: 'follow' })
  if (!res.ok) throw new Error(`打开链接失败 (${res.status})`)
  const html = await res.text()
  const m = html.match(/window\.__INITIAL_STATE__\s*=\s*(.*?)<\/script>/s)
  if (!m) throw new Error('页面里没有帖子数据（可能需要登录或链接失效）：' + res.url)
  const state = JSON.parse(m[1].replace(/\bundefined\b/g, 'null'))

  // 手机版页面和电脑版页面数据放的位置不一样
  let note = state?.noteData?.data?.noteData
  if (!note?.noteId) {
    const map = state?.note?.noteDetailMap || {}
    note = Object.values(map).map((x) => x?.note).find((n) => n?.noteId)
  }
  if (!note?.noteId) throw new Error('页面里没找到帖子内容（可能被删、仅自己可见或要求登录）：' + res.url)

  const shareUrl = link
  const xsec = new URL(res.url).searchParams.get('xsec_token')
  const media = []
  for (const im of note.imageList || []) {
    const fileId = im.fileId || pathFromCdnUrl(im.urlDefault || im.url || im.infoList?.[0]?.url)
    media.push({
      kind: 'image', width: im.width || null, height: im.height || null,
      // 原图是 HEIC，浏览器不一定能显示；要同尺寸的高质量 JPG
      url: fileId ? `https://ci.xiaohongshu.com/${fileId}?imageView2/0/format/jpg/q/95` : (im.urlDefault || im.url),
      fallback: im.urlDefault || im.url,
      ext: 'jpg',
    })
  }
  if (note.type === 'video' && note.video) {
    const v = note.video
    const stream = v.media?.stream || {}
    const best = [...(stream.h264 || []), ...(stream.h265 || [])].sort((a, b) => (b.height || 0) - (a.height || 0))[0]
    const key = v.consumer?.originVideoKey
    const url = best?.masterUrl || (key ? `https://sns-video-bd.xhscdn.com/${key}` : null)
    if (url) media.push({ kind: 'video', url, fallback: best?.backupUrls?.[0], ext: 'mp4', width: best?.width || null, height: best?.height || null, duration_s: v.capa?.duration || (best?.duration ? best.duration / 1000 : null) })
    // 视频帖子的第一张图是封面，放最前面
  }

  const topics = (note.tagList || []).map((t) => t.name).filter(Boolean)
  // 话题单独放在 hashtags，正文里去掉（长的先去，免得 #滑雪 把 #滑雪组队 切坏）
  let body = (note.desc || '').replace(/\[话题\]#/g, ' ')
  for (const t of [...topics].sort((x, y) => y.length - x.length)) body = body.split('#' + t).join(' ')
  body = body.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  const ii = note.interactInfo || {}
  // "1.2万" -> 12000，"" -> null
  const n = (x) => { if (x == null || x === '') return null; const m = String(x).match(/([\d.]+)\s*(万|w)?/i); return m ? Math.round(parseFloat(m[1]) * (m[2] ? 1e4 : 1)) : null }
  const iso = (t) => (t ? new Date(Number(t)).toISOString() : null)
  return {
    note_id: note.noteId,
    note_url: `https://www.xiaohongshu.com/explore/${note.noteId}` + (xsec ? `?xsec_token=${encodeURIComponent(xsec)}&xsec_source=pc_share` : ''),
    title: note.title || null,
    body,
    topics,
    meta: {
      note_id: note.noteId,
      note_type: note.type || null,
      body,
      author: { nickname: note.user?.nickName || note.user?.nickname || null, user_id: note.user?.userId || null, avatar: note.user?.avatar || null },
      published_at: iso(note.time),
      edited_at: iso(note.lastUpdateTime),
      ip_location: note.ipLocation || null,
      metrics: { likes: n(ii.likedCount), collects: n(ii.collectedCount), comments: n(ii.commentCount), shares: n(ii.shareCount) },
      share_url: shareUrl,
      fetched_at: new Date().toISOString(),
    },
    media,
  }
}

function pathFromCdnUrl(u) {
  if (!u) return null
  // http://sns-webpic-qc.xhscdn.com/<日期>/<签名>/<路径>!h5_1080jpg  ->  <路径>
  const m = u.match(/^https?:\/\/[^/]+\/\d+\/[0-9a-f]+\/([^!?]+)/)
  return m ? m[1] : null
}

async function download(item) {
  for (const u of [item.url, item.fallback].filter(Boolean)) {
    const r = await fetch(u, { headers: { 'User-Agent': UA, Referer: 'https://www.xiaohongshu.com/' } })
    if (r.ok) return { buf: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || (item.kind === 'video' ? 'video/mp4' : 'image/jpeg') }
  }
  throw new Error('下载失败：' + item.url)
}

// JPG 实际宽高（下载后以文件为准）
function jpegSize(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null
  let i = 2
  while (i < buf.length) {
    if (buf[i] !== 0xff) return null
    const marker = buf[i + 1], len = buf.readUInt16BE(i + 2)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
    i += 2 + len
  }
  return null
}

// ---------- 存库 ----------
// 存进“帖子”（marketing_posts，origin='collected'），图片/视频是普通素材，用 post_assets 挂上去
async function save(post, opts, env) {
  const need = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_PUBLIC_BASE_URL', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']
  const missing = need.filter((k) => !env[k])
  if (missing.length) throw new Error('.env 里缺：' + missing.join('、'))

  const { createClient } = await import('@supabase/supabase-js')
  const { AwsClient } = await import('aws4fetch')
  const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  const r2 = new AwsClient({ accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY, service: 's3', region: 'auto' })
  const endpoint = `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.R2_BUCKET}`
  const must = ({ data, error }) => { if (error) throw new Error(error.message); return data }

  const row = toPostRow(post)
  const existing = must(await db.from('marketing_posts').select('id, hashtags, external')
    .eq('origin', 'collected').eq('channel', 'xiaohongshu').eq('external->>note_id', post.note_id).maybeSingle())
  let postId
  if (existing) {
    postId = existing.id
    // 用原帖链接更新时，保留以前存的 xhslink 分享链接
    if (!/xhslink\.com/.test(row.external.share_url || '') && existing.external?.share_url) row.external.share_url = existing.external.share_url
    row.hashtags = [...new Set([...(existing.hashtags || []), ...row.hashtags, ...opts.tags])]
    must(await db.from('marketing_posts').update(row).eq('id', postId))
    console.log('已存过，刷新了正文和互动数据')
    if (!opts.refreshMedia) return postId
  } else {
    row.hashtags = [...new Set([...row.hashtags, ...opts.tags])]
    postId = must(await db.from('marketing_posts').insert(row).select('id').single()).id
  }

  const source = `小红书 @${post.meta.author.nickname || '?'}`
  const links = []
  for (const [i, item] of post.media.entries()) {
    const { buf, type } = await download(item)
    const key = `posts/xhs/${post.note_id}/${String(i + 1).padStart(2, '0')}.${item.ext}`
    const put = await r2.fetch(`${endpoint}/${key}`, { method: 'PUT', body: buf, headers: { 'Content-Type': type } })
    if (!put.ok) throw new Error(`传到 R2 失败 (${put.status})：${await put.text()}`)
    const size = item.kind === 'image' ? jpegSize(buf) : null
    const asset = must(await db.from('assets').upsert({
      kind: item.kind, url: `${env.R2_PUBLIC_BASE_URL}/${key}`, storage_key: key, mime_type: type, bytes: buf.length,
      width: size?.width ?? item.width, height: size?.height ?? item.height, duration_s: item.duration_s ?? null,
      title: `${post.title || post.note_id} ${item.kind === 'video' ? '视频' : '图' + (i + 1)}`,
      source, tags: ['小红书'], channels: ['xiaohongshu'],
    }, { onConflict: 'storage_key' }).select('id').single())
    links.push({ post_id: postId, asset_id: asset.id, role: i === 0 ? 'cover' : item.kind === 'video' ? 'video' : 'image', sort_order: i })
    console.log(`  ${key}  ${Math.round(buf.length / 1024)} KB`)
  }
  // 换成这次的图片；以前挂着但这次没有的素材也删掉（连 R2 文件）
  const old = must(await db.from('post_assets').select('asset_id, asset:assets(storage_key)').eq('post_id', postId))
  must(await db.from('post_assets').delete().eq('post_id', postId))
  if (links.length) must(await db.from('post_assets').insert(links))
  const keep = new Set(links.map((l) => l.asset_id))
  for (const o of old.filter((o) => !keep.has(o.asset_id))) {
    const { error } = await db.from('assets').delete().eq('id', o.asset_id)  // 还被别处用着就会失败，留着
    if (!error && o.asset?.storage_key) await r2.fetch(`${endpoint}/${o.asset.storage_key}`, { method: 'DELETE' })
  }
  return postId
}

// 抓到的数据 -> marketing_posts 的一行
export function toPostRow(post) {
  const { body, metrics, published_at, ...external } = post.meta
  return {
    channel: 'xiaohongshu', origin: 'collected', status: 'published',
    title: post.title, body, hashtags: post.topics, language: 'zh',
    published_at, published_url: post.note_url,
    metrics: Object.fromEntries(Object.entries({ likes: metrics.likes, saves: metrics.collects, comments: metrics.comments, shares: metrics.shares }).filter(([, v]) => v != null)),
    metrics_updated_at: post.meta.fetched_at,
    external,
  }
}

// ---------- main ----------
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2))
  try {
    const post = await fetchNote(args.text)
    const { media, ...rest } = post
    console.log(JSON.stringify({ ...rest, media: media.map((m) => ({ kind: m.kind, url: m.url, width: m.width, height: m.height })) }, null, 2))
    if (args.flags.has('dry')) process.exit(0)
    const id = await save(post, { tags: args.tags, refreshMedia: args.flags.has('refresh-media') }, loadEnv())
    console.log(`\n✅ 已存进帖子栏：${post.title}（${post.media.length} 个图片/视频）  post id = ${id}`)
  } catch (e) {
    console.error('❌ ' + e.message)
    process.exit(1)
  }
}
