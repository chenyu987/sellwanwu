import { useEffect, useState } from 'react'
import { supabase, must } from './supabase'
import { Field, TagInput, CopyButton, Thumb, AssetPicker, UploadButton, Modal, toast, move, addUse } from './ui'
import { go } from './App'

export const CHANNELS = {
  xiaohongshu: '小红书', wechat_moments: '朋友圈', wechat_official: '公众号', wechat_channels: '视频号',
  douyin: '抖音', weibo: '微博', instagram: 'Instagram', tiktok: 'TikTok', facebook: 'Facebook',
  pinterest: 'Pinterest', youtube: 'YouTube', x: 'X', email: '邮件', other: '其他',
}
export const POST_STATUS = { idea: '想法', draft: '草稿', ready: '待发', scheduled: '已排期', published: '已发', archived: '归档' }
export const ORIGIN = { own: '我的', collected: '收藏的' }
const METRICS = [['views', '浏览'], ['likes', '点赞'], ['saves', '收藏'], ['comments', '评论'], ['shares', '分享']]

export default function Posts({ id }) {
  return id ? <PostEditor key={id} id={id} /> : <PostList />
}

const fmt = (t) => (t ? new Date(t).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')

function PostList() {
  const [rows, setRows] = useState(null)
  const [channel, setChannel] = useState('')
  const [status, setStatus] = useState('')
  const [origin, setOrigin] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => {
    let query = supabase.from('post_overview').select('*').order('scheduled_at', { ascending: false, nullsFirst: true })
    if (channel) query = query.eq('channel', channel)
    if (status) query = query.eq('status', status)
    if (origin) query = query.eq('origin', origin)
    must(query).then(setRows).catch((e) => toast(e.message, 'error'))
  }, [channel, status, origin])
  const shown = (rows || []).filter((r) => !q || [r.title, r.topic, r.account, r.author, ...(r.hashtags || [])].join(' ').toLowerCase().includes(q.toLowerCase()))
  return (
    <section>
      <div className="bar">
        <h2>帖子</h2>
        <input placeholder="搜索标题 / 主题 / 话题" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={channel} onChange={(e) => setChannel(e.target.value)}>
          <option value="">全部渠道</option>
          {Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={origin} onChange={(e) => setOrigin(e.target.value)}>
          <option value="">我的 + 收藏的</option>
          {Object.entries(ORIGIN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">全部状态</option>
          {Object.entries(POST_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <span className="spacer" />
        <button className="primary" onClick={() => go('posts/new')}>+ 写帖子</button>
      </div>
      {rows === null ? <p className="muted">加载中…</p> : (
        <table className="list posts">
          <thead><tr><th></th><th>帖子</th><th>渠道 / 账号</th><th>主题</th><th>状态</th><th>时间</th><th>浏览 / 赞 / 藏</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} onClick={() => go('posts/' + r.id)}>
                <td className="c-thumb"><Thumb asset={r.cover_url && { kind: /\.(mp4|mov|webm)$/i.test(r.cover_url) ? 'video' : 'image', url: r.cover_url }} size={96} height={128} /></td>
                <td className="c-title"><b>{r.title || '(无标题)'}</b><div className="muted small">{r.asset_count} 个素材{r.products?.length ? ' · ' + r.products.join(', ') : ''}</div></td>
                <td className="small c-channel">{CHANNELS[r.channel]}{r.origin === 'collected' ? ' · @' + (r.author || '?') : r.account ? ' · ' + r.account : ''}</td>
                <td className="small c-topic">{r.topic}</td>
                <td className="c-status">{r.origin === 'collected' ? <span className="pill collected">收藏的</span> : <span className={'pill ' + r.status}>{POST_STATUS[r.status]}</span>}</td>
                <td className="small c-time">{r.published_at ? '发 ' + fmt(r.published_at) : r.scheduled_at ? '排 ' + fmt(r.scheduled_at) : ''}</td>
                <td className="small c-metrics"><span className="m-only muted">浏览 / 赞 / 藏　</span>{[r.metrics?.views ?? '-', r.metrics?.likes ?? '-', r.metrics?.saves ?? '-'].join(' / ')}</td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={7} className="muted">没有帖子</td></tr>}
          </tbody>
        </table>
      )}
    </section>
  )
}

// datetime-local <-> ISO
const toLocal = (t) => {
  if (!t) return ''
  const d = new Date(t)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const fromLocal = (s) => (s ? new Date(s).toISOString() : null)

const EMPTY = {
  channel: 'xiaohongshu', account: '', topic: '', title: '', body: '', hashtags: [], language: 'zh', status: 'draft',
  scheduled_at: null, published_at: null, published_url: '', metrics: {}, notes: '', origin: 'own', external: {},
}

// 参考帖子要用到的字段（含封面）
const REF_SELECT = 'id, title, body, hashtags, channel, origin, status, metrics, published_at, published_url, external, post_assets(role, sort_order, asset:assets(id, url, kind))'
const coverOf = (post) => [...(post.post_assets || [])].sort((a, b) => (b.role === 'cover') - (a.role === 'cover') || a.sort_order - b.sort_order)[0]?.asset

function PostEditor({ id: rawId }) {
  // #/posts/new?ref=<id>,<id>：带着参考帖子新写一条
  const [id, query] = rawId.split('?')
  const isNew = id === 'new'
  const initRefs = new URLSearchParams(query || '').get('ref')?.split(',').filter(Boolean) || []
  const [p, setP] = useState(isNew ? EMPTY : null)
  const [refs, setRefs] = useState([]) // [{post, collapsed}]
  const [assets, setAssets] = useState([]) // [{asset, role}]
  const [productIds, setProductIds] = useState([])
  const [products, setProducts] = useState([])
  const [suggest, setSuggest] = useState({ accounts: [], topics: [], hashtags: [] })
  const [picker, setPicker] = useState(false)
  const [pq, setPq] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    (async () => {
      const [prods, all] = await Promise.all([
        must(supabase.from('products').select('id,handle,title,title_zh,status').order('title')),
        must(supabase.from('marketing_posts').select('account,topic,hashtags')),
      ])
      setProducts(prods)
      setSuggest({
        accounts: [...new Set(all.map((x) => x.account).filter(Boolean))],
        topics: [...new Set(all.map((x) => x.topic).filter(Boolean))],
        hashtags: [...new Set(all.flatMap((x) => x.hashtags || []))],
      })
      if (isNew) {
        if (initRefs.length) {
          const rows = await must(supabase.from('marketing_posts').select(REF_SELECT).in('id', initRefs))
          setRefs(initRefs.map((r) => rows.find((x) => x.id === r)).filter(Boolean).map((post) => ({ post, collapsed: false })))
        }
        return
      }
      const [post, pa, pp, pr] = await Promise.all([
        must(supabase.from('marketing_posts').select('*').eq('id', id).single()),
        must(supabase.from('post_assets').select('role, sort_order, asset:assets(*)').eq('post_id', id).order('sort_order')),
        must(supabase.from('post_products').select('product_id').eq('post_id', id)),
        must(supabase.from('post_references').select(`sort_order, collapsed, ref:marketing_posts!post_references_ref_post_id_fkey(${REF_SELECT})`).eq('post_id', id).order('sort_order')),
      ])
      setRefs(pr.filter((r) => r.ref).map((r) => ({ post: r.ref, collapsed: r.collapsed })))
      setP({ ...EMPTY, ...Object.fromEntries(Object.entries(post).map(([k, v]) => [k, v ?? EMPTY[k] ?? v])) })
      setAssets(pa)
      setProductIds(pp.map((x) => x.product_id))
    })().catch((e) => toast(e.message, 'error'))
  }, [id])

  if (!p) return <p className="muted">加载中…</p>
  const set = (k, v) => setP((x) => ({ ...x, [k]: v }))
  const now = new Date()
  const folder = `posts/${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const addAssets = (list) => setAssets((xs) => [...xs, ...list.filter((a) => !xs.find((x) => x.asset.id === a.id))
    .map((a, i) => ({ asset: a, role: a.kind === 'video' ? 'video' : (!xs.length && i === 0 ? 'cover' : 'image') }))])

  async function save() {
    if (p.status === 'scheduled' && !p.scheduled_at) return toast('“已排期”要填计划发布时间', 'error')
    setSaving(true)
    try {
      const metrics = Object.fromEntries(Object.entries(p.metrics || {}).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, Number(v)]))
      const row = {
        channel: p.channel, account: p.account || null, topic: p.topic || null, title: p.title || null, body: p.body || null,
        hashtags: p.hashtags || [], language: p.language || 'zh', status: p.status,
        scheduled_at: p.scheduled_at || null, published_at: p.published_at || null, published_url: p.published_url || null,
        metrics, notes: p.notes || null,
      }
      if (!isNew) {
        const old = await must(supabase.from('marketing_posts').select('metrics').eq('id', id).single())
        if (JSON.stringify(old.metrics) !== JSON.stringify(metrics)) row.metrics_updated_at = new Date().toISOString()
      } else if (Object.keys(metrics).length) row.metrics_updated_at = new Date().toISOString()
      const saved = isNew
        ? await must(supabase.from('marketing_posts').insert(row).select().single())
        : await must(supabase.from('marketing_posts').update(row).eq('id', id).select().single())
      const pid = saved.id
      await must(supabase.from('post_assets').delete().eq('post_id', pid))
      if (assets.length) await must(supabase.from('post_assets').insert(assets.map((a, i) => ({ post_id: pid, asset_id: a.asset.id, role: a.role, sort_order: i }))))
      if (p.origin !== 'collected') await addUse(assets.map((a) => a.asset), p.channel) // 用在这个帖子 = 用在这个平台
      await must(supabase.from('post_products').delete().eq('post_id', pid))
      if (productIds.length) await must(supabase.from('post_products').insert(productIds.map((x) => ({ post_id: pid, product_id: x }))))
      await must(supabase.from('post_references').delete().eq('post_id', pid))
      if (refs.length) await must(supabase.from('post_references').insert(refs.map((r, i) => ({ post_id: pid, ref_post_id: r.post.id, sort_order: i, collapsed: r.collapsed }))))
      toast('已保存')
      if (isNew) go('posts/' + pid); else setP((x) => ({ ...x, published_at: saved.published_at }))
    } catch (e) {
      toast('保存失败：' + e.message, 'error')
    }
    setSaving(false)
  }

  async function remove() {
    if (!confirm('删除这条帖子？（素材本身会留在素材库）')) return
    try { await must(supabase.from('marketing_posts').delete().eq('id', id)); toast('已删除'); go('posts') }
    catch (e) { toast(e.message, 'error') }
  }

  const tagText = (p?.hashtags || []).map((h) => '#' + h).join(' ')
  // 小红书里话题一般放在正文最后，所以“正文 + 话题”一起复制最常用
  const bodyWithTags = [p?.body, tagText].filter(Boolean).join('\n\n')
  const allText = [p?.title, bodyWithTags].filter(Boolean).join('\n\n')

  const shownProducts = products.filter((x) => productIds.includes(x.id) ||
    (pq && [x.title, x.title_zh, x.handle].join(' ').toLowerCase().includes(pq.toLowerCase())))

  return (
    <section className="editor">
      <div className="bar sticky">
        <a href="#/posts">← 帖子</a>
        <h2>{isNew ? '写帖子' : p.title || '(无标题)'}</h2>
        <span className="spacer" />
        <CopyButton className="" text={allText} label="复制全部" done="标题 + 正文 + 话题已复制" />
        {!isNew && <button className="danger" onClick={remove}>删除</button>}
        <button className="primary" disabled={saving} onClick={save}>{saving ? '保存中…' : '保存'}</button>
      </div>

      {p.origin === 'collected' && <CollectedInfo p={p} />}
      {p.origin !== 'collected' && (
        <References refs={refs} setRefs={setRefs} selfId={isNew ? null : id}
          addTags={(tags) => set('hashtags', [...new Set([...(p.hashtags || []), ...tags])])} />
      )}

      <div className="card">
        <div className="form">
          <Field label="渠道" required>
            <select value={p.channel} onChange={(e) => set('channel', e.target.value)}>
              {Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          {p.origin !== 'collected' && <Field label="用哪个号发">
            <input list="accounts" value={p.account ?? ''} onChange={(e) => set('account', e.target.value)} />
            <datalist id="accounts">{suggest.accounts.map((a) => <option key={a} value={a} />)}</datalist>
          </Field>}
          <Field label="主题" hint="如 雪票、钻戒，方便以后筛选">
            <input list="topics" value={p.topic ?? ''} onChange={(e) => set('topic', e.target.value)} />
            <datalist id="topics">{suggest.topics.map((a) => <option key={a} value={a} />)}</datalist>
          </Field>
          <Field label="状态">
            <select value={p.status} onChange={(e) => set('status', e.target.value)}>
              {Object.entries(POST_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label={`标题（${(p.title || '').length} 字）`} wide action={<CopyButton text={p.title} done="标题已复制" />}>
            <input value={p.title ?? ''} onChange={(e) => set('title', e.target.value)} />
          </Field>
          <Field label={`正文（${(p.body || '').length} 字）`} wide action={<>
            <CopyButton text={p.body} label="复制正文" done="正文已复制" />
            <CopyButton text={bodyWithTags} label="正文 + 话题" done="正文和话题已复制" />
          </>}>
            <textarea rows={10} value={p.body ?? ''} onChange={(e) => set('body', e.target.value)} />
          </Field>
          <Field label={`话题（${(p.hashtags || []).length} 个）`} hint="输入后按回车、空格或逗号添加；点 × 删除；可以一次粘贴一串 #话题" wide
            action={<CopyButton text={tagText} label="复制话题" done="话题已复制" />}>
            <TagInput value={p.hashtags} onChange={(v) => set('hashtags', v)} placeholder="滑雪 雪票 崇礼" suggestions={suggest.hashtags} />
          </Field>
          <Field label="计划发布时间" required={p.status === 'scheduled'}>
            <input type="datetime-local" value={toLocal(p.scheduled_at)} onChange={(e) => set('scheduled_at', fromLocal(e.target.value))} />
          </Field>
          <Field label="实际发布时间" hint="标成“已发”时自动填">
            <input type="datetime-local" value={toLocal(p.published_at)} onChange={(e) => set('published_at', fromLocal(e.target.value))} />
          </Field>
          <Field label="发布链接" wide><input type="url" value={p.published_url ?? ''} onChange={(e) => set('published_url', e.target.value)} placeholder="https://" /></Field>
          <Field label="语言">
            <select value={p.language} onChange={(e) => set('language', e.target.value)}>
              <option value="zh">中文</option><option value="en">English</option>
            </select>
          </Field>
        </div>
      </div>

      <div className="card">
        <div className="bar"><h3>配图 / 视频</h3><span className="spacer" />
          <UploadButton folder={folder} channels={[p.channel]} onUploaded={(a) => addAssets([a])} />
          <button onClick={() => setPicker(true)}>从素材库选</button>
        </div>
        {picker && <AssetPicker folder={folder} use={p.channel} exclude={assets.map((a) => a.asset.id)} onClose={() => setPicker(false)} onPick={addAssets} />}
        <div className="grid">
          {assets.map((a, i) => (
            <div key={a.asset.id} className="tile">
              <Thumb asset={a.asset} size={140} />
              <select value={a.role} onChange={(e) => setAssets((xs) => xs.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)))}>
                <option value="cover">封面</option><option value="image">图片</option><option value="video">视频</option>
              </select>
              <div className="row">
                <button className="ghost" onClick={() => setAssets((xs) => move(xs, i, -1))}>←</button>
                <button className="ghost" onClick={() => setAssets((xs) => move(xs, i, 1))}>→</button>
                <button className="ghost" onClick={() => setAssets((xs) => xs.filter((_, j) => j !== i))}>✕</button>
              </div>
            </div>
          ))}
          {!assets.length && <p className="muted">还没有配图。</p>}
        </div>
      </div>

      <div className="card">
        <h3>提到的商品（可不选）</h3>
        <input placeholder="搜索商品来添加" value={pq} onChange={(e) => setPq(e.target.value)} />
        <div className="checks col">
          {shownProducts.map((x) => (
            <label key={x.id} className="check">
              <input type="checkbox" checked={productIds.includes(x.id)}
                onChange={(e) => setProductIds((ids) => (e.target.checked ? [...ids, x.id] : ids.filter((i) => i !== x.id)))} />
              {x.title_zh || x.title} <span className="muted small">{x.handle}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="card">
        <h3>数据</h3>
        <div className="form">
          {METRICS.map(([k, label]) => (
            <Field key={k} label={label}>
              <input type="number" min={0} value={p.metrics?.[k] ?? ''} onChange={(e) => set('metrics', { ...p.metrics, [k]: e.target.value })} />
            </Field>
          ))}
        </div>
        {p.metrics_updated_at && <p className="hint">上次更新 {fmt(p.metrics_updated_at)}</p>}
      </div>

      <div className="card">
        <Field label="内部备注" wide><textarea rows={2} value={p.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></Field>
      </div>
    </section>
  )
}

// 收藏的别人的帖子：作者、链接（可以重新抓取更新）、抓取时间
function CollectedInfo({ p }) {
  const ex = p.external || {}
  const t = (x) => (x ? new Date(x).toLocaleString('zh-CN', { hour12: false }) : '-')
  return (
    <div className="card">
      <div className="xhs-author">
        {ex.author?.avatar && <img src={ex.author.avatar} alt="" />}
        <div>
          <b>@{ex.author?.nickname || '?'}</b> <span className="pill collected">收藏的{CHANNELS[p.channel]}帖子</span>
          <div className="small muted">原帖发布 {t(p.published_at)}{ex.edited_at ? `　编辑 ${t(ex.edited_at)}` : ''}　抓取于 {t(p.metrics_updated_at || ex.fetched_at)}</div>
        </div>
      </div>
      <div className="xhs-links" style={{ marginTop: 10 }}>
        <LinkRow label="分享链接" url={ex.share_url} />
        <LinkRow label="原帖链接" url={p.published_url} />
        <div className="small muted">要更新这条帖子（互动数据、正文、图片），跟 Claude 说“更新这个帖子”并贴上面任一链接。</div>
      </div>
      <div style={{ marginTop: 10 }}><button className="primary" onClick={() => go('posts/new?ref=' + p.id)}>参考它写新帖子</button></div>
    </div>
  )
}

function LinkRow({ label, url }) {
  if (!url) return null
  return (
    <div className="link-row">
      <span className="small muted nowrap">{label}</span>
      <a className="small ellipsis" href={url} target="_blank" rel="noreferrer">{url}</a>
      <button className="ghost small" onClick={() => navigator.clipboard.writeText(url).then(() => toast('链接已复制'))}>复制</button>
    </div>
  )
}

// ---------- 写帖子时的参考帖子 ----------
// 并排显示一条或多条帖子的文字，可折叠、调顺序、复制正文、把话题加进自己的帖子
function References({ refs, setRefs, selfId, addTags }) {
  const [picking, setPicking] = useState(false)
  const [pinned, setPinned] = useState(true)
  const shown = refs.filter((r) => !r.collapsed)
  const toggle = (i) => setRefs((xs) => xs.map((x, j) => (j === i ? { ...x, collapsed: !x.collapsed } : x)))
  const copy = (t, msg) => navigator.clipboard.writeText(t).then(() => toast(msg))

  return (
    <div className={'card refs' + (pinned && shown.length ? ' pinned' : '')}>
      <div className="bar">
        <h3>参考帖子{refs.length ? `（${refs.length}）` : ''}</h3>
        <div className="ref-chips">
          {refs.map((r, i) => (
            <button key={r.post.id} className={'chip' + (r.collapsed ? '' : ' on')} onClick={() => toggle(i)}
              title={r.collapsed ? '点一下展开' : '点一下收起'}>
              {r.post.title || '(无标题)'}
            </button>
          ))}
        </div>
        <span className="spacer" />
        {!!refs.length && <>
          <button className="ghost small" onClick={() => setRefs((xs) => xs.map((x) => ({ ...x, collapsed: false })))}>全部展开</button>
          <button className="ghost small" onClick={() => setRefs((xs) => xs.map((x) => ({ ...x, collapsed: true })))}>全部收起</button>
          <label className="check small"><input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /><span className="hide-mobile">写的时候</span>固定在上面</label>
        </>}
        <button onClick={() => setPicking(true)}>+ 添加参考</button>
      </div>
      {!refs.length && <p className="muted small">写之前可以把收藏的帖子放在这里对照着看，选几条都行。</p>}
      {!!shown.length && (
        <div className="ref-cols">
          {refs.map((r, i) => r.collapsed ? null : (
            <div key={r.post.id} className="ref-col">
              <div className="ref-head">
                <a href={'#/posts/' + r.post.id} target="_blank" rel="noreferrer"><Thumb asset={coverOf(r.post)} size={54} height={72} /></a>
                <div className="grow">
                  <b className="ref-title">{r.post.title || '(无标题)'}</b>
                  <div className="small muted ellipsis">
                    {r.post.origin === 'collected' ? '@' + (r.post.external?.author?.nickname || '?') : '我的 · ' + POST_STATUS[r.post.status]}
                  </div>
                  <div className="small muted">♥ {r.post.metrics?.likes ?? '-'}　★ {r.post.metrics?.saves ?? '-'}　💬 {r.post.metrics?.comments ?? '-'}</div>
                </div>
              </div>
              <div className="ref-body">{r.post.body || <span className="muted">（没有正文）</span>}</div>
              {!!r.post.hashtags?.length && <div className="small muted ref-tags">{r.post.hashtags.map((h) => '#' + h).join(' ')}</div>}
              <div className="ref-actions">
                <button className="ghost small" onClick={() => copy([r.post.title, r.post.body].filter(Boolean).join('\n\n'), '已复制它的标题和正文')}>复制正文</button>
                {!!r.post.hashtags?.length && <button className="ghost small" onClick={() => { addTags(r.post.hashtags); toast('话题已加到你的帖子') }}>用它的话题</button>}
                <span className="spacer" />
                <button className="ghost small hide-mobile" title="往前" onClick={() => setRefs((xs) => move(xs, i, -1))}>←</button>
                <button className="ghost small hide-mobile" title="往后" onClick={() => setRefs((xs) => move(xs, i, 1))}>→</button>
                <button className="ghost small" title="收起" onClick={() => toggle(i)}>收起</button>
                <button className="ghost small" title="不再参考" onClick={() => setRefs((xs) => xs.filter((_, j) => j !== i))}>✕</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {picking && <RefPicker exclude={[selfId, ...refs.map((r) => r.post.id)].filter(Boolean)} onClose={() => setPicking(false)}
        onPick={(posts) => setRefs((xs) => [...xs, ...posts.map((post) => ({ post, collapsed: false }))])} />}
    </div>
  )
}

function RefPicker({ exclude, onClose, onPick }) {
  const [list, setList] = useState(null)
  const [q, setQ] = useState('')
  const [origin, setOrigin] = useState('collected')
  const [sel, setSel] = useState([])
  useEffect(() => {
    let query = supabase.from('marketing_posts').select(REF_SELECT).order('published_at', { ascending: false, nullsFirst: false }).limit(300)
    if (origin) query = query.eq('origin', origin)
    must(query).then(setList).catch((e) => toast(e.message, 'error'))
  }, [origin])
  const shown = (list || []).filter((x) => !exclude.includes(x.id))
    .filter((x) => !q || [x.title, x.body, x.external?.author?.nickname, ...(x.hashtags || [])].join(' ').toLowerCase().includes(q.toLowerCase()))
  const toggle = (x) => setSel((s) => (s.find((y) => y.id === x.id) ? s.filter((y) => y.id !== x.id) : [...s, x]))
  return (
    <Modal title="选参考帖子" onClose={onClose} footer={<>
      <span className="spacer" /><button onClick={onClose}>取消</button>
      <button className="primary" disabled={!sel.length} onClick={() => { onPick(sel); onClose() }}>参考 {sel.length || ''} 条</button>
    </>}>
      <div className="filters">
        <input placeholder="搜索标题 / 正文 / 作者 / 话题" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <select value={origin} onChange={(e) => setOrigin(e.target.value)}>
          <option value="collected">收藏的</option><option value="own">我的</option><option value="">全部</option>
        </select>
      </div>
      {list === null ? <p className="muted">加载中…</p> : (
        <div className="grid picker">
          {shown.map((x) => (
            <div key={x.id} className={'tile' + (sel.find((y) => y.id === x.id) ? ' selected' : '')} onClick={() => toggle(x)}>
              <Thumb asset={coverOf(x)} size={110} />
              <div className="small ref-title"><b>{x.title || '(无标题)'}</b></div>
              <div className="small muted ellipsis">{x.origin === 'collected' ? '@' + (x.external?.author?.nickname || '?') : POST_STATUS[x.status]}</div>
              <div className="small muted">♥ {x.metrics?.likes ?? '-'}　★ {x.metrics?.saves ?? '-'}</div>
            </div>
          ))}
          {!shown.length && <p className="muted">没有可选的帖子。</p>}
        </div>
      )}
    </Modal>
  )
}
