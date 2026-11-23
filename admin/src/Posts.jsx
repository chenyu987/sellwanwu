import { useEffect, useState } from 'react'
import { supabase, must } from './supabase'
import { Field, ListInput, Thumb, AssetPicker, UploadButton, toast, move } from './ui'
import { go } from './App'

export const CHANNELS = {
  xiaohongshu: '小红书', wechat_moments: '朋友圈', wechat_official: '公众号', wechat_channels: '视频号',
  douyin: '抖音', weibo: '微博', instagram: 'Instagram', tiktok: 'TikTok', facebook: 'Facebook',
  pinterest: 'Pinterest', youtube: 'YouTube', x: 'X', email: '邮件', other: '其他',
}
export const POST_STATUS = { idea: '想法', draft: '草稿', ready: '待发', scheduled: '已排期', published: '已发', archived: '归档' }
const METRICS = [['views', '浏览'], ['likes', '点赞'], ['saves', '收藏'], ['comments', '评论'], ['shares', '分享']]

export default function Posts({ id }) {
  return id ? <PostEditor key={id} id={id} /> : <PostList />
}

const fmt = (t) => (t ? new Date(t).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')

function PostList() {
  const [rows, setRows] = useState(null)
  const [channel, setChannel] = useState('')
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => {
    let query = supabase.from('post_overview').select('*').order('scheduled_at', { ascending: false, nullsFirst: true })
    if (channel) query = query.eq('channel', channel)
    if (status) query = query.eq('status', status)
    must(query).then(setRows).catch((e) => toast(e.message, 'error'))
  }, [channel, status])
  const shown = (rows || []).filter((r) => !q || [r.title, r.topic, r.account, ...(r.hashtags || [])].join(' ').toLowerCase().includes(q.toLowerCase()))
  return (
    <section>
      <div className="bar">
        <h2>帖子</h2>
        <input placeholder="搜索标题 / 主题 / 话题" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={channel} onChange={(e) => setChannel(e.target.value)}>
          <option value="">全部渠道</option>
          {Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">全部状态</option>
          {Object.entries(POST_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <span className="spacer" />
        <button className="primary" onClick={() => go('posts/new')}>+ 写帖子</button>
      </div>
      {rows === null ? <p className="muted">加载中…</p> : (
        <table className="list">
          <thead><tr><th></th><th>帖子</th><th>渠道 / 账号</th><th>主题</th><th>状态</th><th>时间</th><th>浏览 / 赞</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} onClick={() => go('posts/' + r.id)}>
                <td><Thumb asset={r.cover_url && { kind: /\.(mp4|mov|webm)$/i.test(r.cover_url) ? 'video' : 'image', url: r.cover_url }} size={44} /></td>
                <td><b>{r.title || '(无标题)'}</b><div className="muted small">{r.asset_count} 个素材{r.products?.length ? ' · ' + r.products.join(', ') : ''}</div></td>
                <td className="small">{CHANNELS[r.channel]}{r.account ? ' · ' + r.account : ''}</td>
                <td className="small">{r.topic}</td>
                <td><span className={'pill ' + r.status}>{POST_STATUS[r.status]}</span></td>
                <td className="small">{r.published_at ? '发 ' + fmt(r.published_at) : r.scheduled_at ? '排 ' + fmt(r.scheduled_at) : ''}</td>
                <td className="small">{r.metrics?.views ?? ''}{r.metrics?.likes != null ? ' / ' + r.metrics.likes : ''}</td>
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
  scheduled_at: null, published_at: null, published_url: '', metrics: {}, notes: '',
}

function PostEditor({ id }) {
  const isNew = id === 'new'
  const [p, setP] = useState(isNew ? EMPTY : null)
  const [assets, setAssets] = useState([]) // [{asset, role}]
  const [productIds, setProductIds] = useState([])
  const [products, setProducts] = useState([])
  const [suggest, setSuggest] = useState({ accounts: [], topics: [] })
  const [picker, setPicker] = useState(false)
  const [pq, setPq] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    (async () => {
      const [prods, all] = await Promise.all([
        must(supabase.from('products').select('id,handle,title,title_zh,status').order('title')),
        must(supabase.from('marketing_posts').select('account,topic')),
      ])
      setProducts(prods)
      setSuggest({
        accounts: [...new Set(all.map((x) => x.account).filter(Boolean))],
        topics: [...new Set(all.map((x) => x.topic).filter(Boolean))],
      })
      if (isNew) return
      const [post, pa, pp] = await Promise.all([
        must(supabase.from('marketing_posts').select('*').eq('id', id).single()),
        must(supabase.from('post_assets').select('role, sort_order, asset:assets(*)').eq('post_id', id).order('sort_order')),
        must(supabase.from('post_products').select('product_id').eq('post_id', id)),
      ])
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
      await must(supabase.from('post_products').delete().eq('post_id', pid))
      if (productIds.length) await must(supabase.from('post_products').insert(productIds.map((x) => ({ post_id: pid, product_id: x }))))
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

  function copyText() {
    const text = [p.title, p.body, (p.hashtags || []).map((h) => '#' + h).join(' ')].filter(Boolean).join('\n\n')
    navigator.clipboard.writeText(text).then(() => toast('标题 + 正文 + 话题已复制'))
  }

  const shownProducts = products.filter((x) => productIds.includes(x.id) ||
    (pq && [x.title, x.title_zh, x.handle].join(' ').toLowerCase().includes(pq.toLowerCase())))

  return (
    <section className="editor">
      <div className="bar sticky">
        <a href="#/posts">← 帖子</a>
        <h2>{isNew ? '写帖子' : p.title || '(无标题)'}</h2>
        <span className="spacer" />
        <button onClick={copyText}>复制文案</button>
        {!isNew && <button className="danger" onClick={remove}>删除</button>}
        <button className="primary" disabled={saving} onClick={save}>{saving ? '保存中…' : '保存'}</button>
      </div>

      <div className="card">
        <div className="form">
          <Field label="渠道" required>
            <select value={p.channel} onChange={(e) => set('channel', e.target.value)}>
              {Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="用哪个号发">
            <input list="accounts" value={p.account ?? ''} onChange={(e) => set('account', e.target.value)} />
            <datalist id="accounts">{suggest.accounts.map((a) => <option key={a} value={a} />)}</datalist>
          </Field>
          <Field label="主题" hint="如 雪票、钻戒，方便以后筛选">
            <input list="topics" value={p.topic ?? ''} onChange={(e) => set('topic', e.target.value)} />
            <datalist id="topics">{suggest.topics.map((a) => <option key={a} value={a} />)}</datalist>
          </Field>
          <Field label="状态">
            <select value={p.status} onChange={(e) => set('status', e.target.value)}>
              {Object.entries(POST_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="标题" wide><input value={p.title ?? ''} onChange={(e) => set('title', e.target.value)} /></Field>
          <Field label={`正文（${(p.body || '').length} 字）`} wide>
            <textarea rows={10} value={p.body ?? ''} onChange={(e) => set('body', e.target.value)} />
          </Field>
          <Field label="话题标签" hint="不用加 #，用逗号或空格分隔" wide>
            <ListInput value={p.hashtags} onChange={(v) => set('hashtags', v)} placeholder="滑雪, 雪票, 崇礼" />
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
          <UploadButton folder={folder} onUploaded={(a) => addAssets([a])} />
          <button onClick={() => setPicker(true)}>从素材库选</button>
        </div>
        {picker && <AssetPicker folder={folder} exclude={assets.map((a) => a.asset.id)} onClose={() => setPicker(false)} onPick={addAssets} />}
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
