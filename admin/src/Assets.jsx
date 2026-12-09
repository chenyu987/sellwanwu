import { useEffect, useState } from 'react'
import { supabase, must } from './supabase'
import { go } from './App'
import { deleteFromR2 } from './upload'
import { Field, ListInput, Thumb, UploadButton, Modal, toast, saveImage, isPhone } from './ui'

const KIND = { image: '图片', video: '视频', model_3d: '3D', document: '文档' }
const size = (b) => (b == null ? '' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.round(b / 1e3) + ' KB')

export default function Assets() {
  const [list, setList] = useState(null)
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('')
  const [tag, setTag] = useState('')
  const [edit, setEdit] = useState(null)

  async function load() {
    let query = supabase.from('assets')
      .select('*, product_media(product:products(id,title)), post_assets(post:marketing_posts(id,title))')
      .order('created_at', { ascending: false }).limit(500)
    if (kind) query = query.eq('kind', kind)
    if (tag) query = query.contains('tags', [tag])
    setList(await must(query))
  }
  useEffect(() => { load().catch((e) => toast(e.message, 'error')) }, [kind, tag])

  const shown = (list || []).filter((a) => !q || [a.title, a.storage_key, a.source, ...(a.tags || [])].join(' ').toLowerCase().includes(q.toLowerCase()))
  const allTags = [...new Set((list || []).flatMap((a) => a.tags || []))].sort()

  return (
    <section>
      <div className="bar">
        <h2>素材库</h2>
        <input placeholder="搜索标题 / 标签 / 来源" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">全部类型</option>
          {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={tag} onChange={(e) => setTag(e.target.value)}>
          <option value="">全部标签</option>
          {allTags.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <span className="spacer" />
        <UploadButton folder="library" onUploaded={(a) => setList((l) => [{ ...a, product_media: [], post_assets: [] }, ...(l || [])])} />
      </div>
      <p className="hint">这里传的放在 library/ 下；在商品或帖子页面里上传的会自动放进对应文件夹，也都会出现在这里。</p>
      {list === null ? <p className="muted">加载中…</p> : (
        <div className="grid">
          {shown.map((a) => {
            const used = a.product_media.length + a.post_assets.length
            return (
              <div key={a.id} className="tile" onClick={() => setEdit(a)}>
                <div className="tile-img"><Thumb asset={a} size={160} />{a.design && <span className="badge">成图</span>}</div>
                <div className="small ellipsis"><b>{a.title || a.storage_key}</b></div>
                <div className="small muted">{KIND[a.kind]} {a.width ? `${a.width}×${a.height}` : ''} {size(a.bytes)}</div>
                <div className="small muted">{used ? `用在 ${used} 处` : '未使用'}</div>
              </div>
            )
          })}
          {!shown.length && <p className="muted">没有素材。</p>}
        </div>
      )}
      {edit && <AssetEdit asset={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
    </section>
  )
}

function AssetEdit({ asset, onClose, onSaved }) {
  const [a, setA] = useState(asset)
  const set = (k, v) => setA((x) => ({ ...x, [k]: v }))
  const used = [...asset.product_media.map((x) => x.product && ['商品', x.product.title, '#/products/' + x.product.id]),
                ...asset.post_assets.map((x) => x.post && ['帖子', x.post.title || '(无标题)', '#/posts/' + x.post.id])].filter(Boolean)

  async function save() {
    try {
      await must(supabase.from('assets').update({ title: a.title || null, alt: a.alt || null, tags: a.tags || [], source: a.source || null }).eq('id', a.id))
      toast('已保存'); onSaved()
    } catch (e) { toast(e.message, 'error') }
  }
  async function remove() {
    if (used.length) return toast('这个素材还被用着，先在商品/帖子里去掉', 'error')
    if (!confirm('彻底删除这个文件？')) return
    try {
      await must(supabase.from('assets').delete().eq('id', a.id))
      await deleteFromR2(a.storage_key)
      toast('已删除'); onSaved()
    } catch (e) { toast(e.message, 'error') }
  }

  return (
    <Modal title="素材" onClose={onClose} footer={<>
      <button className="danger" onClick={remove}>删除</button>
      {a.kind === 'image' && <button onClick={() => { onClose(); go('design/' + a.id) }}>{a.design ? '改文字' : '加文字做成图'}</button>}
      <span className="spacer" />
      {a.kind === 'image' && <button onClick={() => saveImage(a.url, (a.title || 'image') + '.' + (a.url.split('.').pop() || 'jpg'))
        .then((r) => r === 'downloaded' && toast('已下载')).catch((e) => toast(e.message, 'error'))}>{isPhone() ? '存到手机' : '下载'}</button>}
      <button onClick={onClose}>取消</button><button className="primary" onClick={save}>保存</button>
    </>}>
      <div className="asset-preview">
        {a.kind === 'video' ? <video src={a.url} controls /> : a.kind === 'image' ? <img src={a.url} alt="" /> : null}
      </div>
      <div className="form">
        <Field label="标题" wide><input value={a.title ?? ''} onChange={(e) => set('title', e.target.value)} /></Field>
        <Field label="alt 文字（给网站/搜索引擎看的描述）" wide><input value={a.alt ?? ''} onChange={(e) => set('alt', e.target.value)} /></Field>
        <Field label="标签" hint="逗号分隔"><ListInput value={a.tags} onChange={(v) => set('tags', v)} /></Field>
        <Field label="来源" hint="供应商、Canva、自己拍、AI 生成…"><input value={a.source ?? ''} onChange={(e) => set('source', e.target.value)} /></Field>
      </div>
      <p className="small muted">
        地址：<a href={a.url} target="_blank" rel="noreferrer">{a.storage_key || a.url}</a>
        <button className="ghost small" onClick={() => navigator.clipboard.writeText(a.url).then(() => toast('地址已复制'))}>复制</button>
      </p>
      {a.derived_from && <p className="small muted">这是在另一张素材上加字做成的成图，点“改文字”能接着改。</p>}
      <div className="small">
        {used.length ? used.map(([t, name, href], i) => <div key={i}>{t}：<a href={href} onClick={onClose}>{name}</a></div>) : <span className="muted">没有被商品或帖子用到</span>}
      </div>
    </Modal>
  )
}
