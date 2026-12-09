import { useEffect, useState } from 'react'
import { supabase, must } from './supabase'
import { go } from './App'
import { deleteFromR2 } from './upload'
import { Field, ListInput, Thumb, UploadButton, Modal, toast, saveImage, isPhone, USES, useLabel, UseChips } from './ui'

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

  // 栏目：小红书 / 朋友圈 / 电商 一直在，别的平台有素材才出现，最后是“通用”（没标用途的）。
  // 一张图标了几个用途，就在几个栏目里都出现。
  const others = [...new Set(shown.flatMap((a) => a.channels || []))].filter((u) => !USES.some(([k]) => k === u))
  const sections = [
    ...USES.map(([k, label]) => ({ key: k, label, items: shown.filter((a) => (a.channels || []).includes(k)), use: k })),
    ...others.map((k) => ({ key: k, label: useLabel(k), items: shown.filter((a) => (a.channels || []).includes(k)), use: k })),
    { key: '_none', label: '通用（没标用途）', items: shown.filter((a) => !(a.channels || []).length) },
  ]
  // 收起（只剩栏目名）和隐藏（整栏都看不到）分开记，都存在这台设备上
  const saved = (k) => { try { return JSON.parse(localStorage.getItem(k) || '[]') } catch { return [] } }
  const [collapsed, setCollapsed] = useState(() => saved('assets.collapsed'))
  const [hiddenSecs, setHiddenSecs] = useState(() => saved('assets.hiddenSections'))
  const flip = (setter, key) => (k) => setter((h) => {
    const n = h.includes(k) ? h.filter((x) => x !== k) : [...h, k]
    localStorage.setItem(key, JSON.stringify(n)); return n
  })
  const toggleSection = flip(setCollapsed, 'assets.collapsed')
  const toggleHidden = flip(setHiddenSecs, 'assets.hiddenSections')
  const setAll = (hide) => { const n = hide ? sections.map((x) => x.key) : []; localStorage.setItem('assets.collapsed', JSON.stringify(n)); setCollapsed(n) }

  // 拖到别的栏目：默认“移过去”（从原来那栏去掉）；按住 ⌥/Alt 或 Ctrl 拖 = 两个栏目都放
  const [over, setOver] = useState(null)
  async function dropTo(target, e) {
    e.preventDefault(); setOver(null)
    let data; try { data = JSON.parse(e.dataTransfer.getData('application/x-asset')) } catch { return }
    const a = (list || []).find((x) => x.id === data.id)
    if (!a || data.from === target) return
    const keep = e.altKey || e.ctrlKey || e.metaKey || data.copy
    let ch = [...(a.channels || [])]
    if (!keep && data.from !== '_none') ch = ch.filter((u) => u !== data.from)
    if (target !== '_none' && !ch.includes(target)) ch.push(target)
    if (target === '_none' && keep) return toast('“通用”就是没标用途；要两边都放请拖到具体的栏目')
    try {
      await must(supabase.from('assets').update({ channels: ch }).eq('id', a.id))
      setList((l) => l.map((x) => (x.id === a.id ? { ...x, channels: ch } : x)))
      const name = sections.find((x) => x.key === target)?.label
      toast(target === '_none' ? '已改成通用' : keep ? `已同时放进「${name}」` : `已移到「${name}」`)
    } catch (err) { toast(err.message, 'error') }
  }
  const added = (a) => setList((l) => [{ ...a, product_media: [], post_assets: [] }, ...(l || [])])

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
        <button className="ghost small" onClick={() => setAll(false)}>全部展开</button>
        <button className="ghost small" onClick={() => setAll(true)}>全部收起</button>
      </div>
      <div className="sec-switch">
        <span className="small muted">显示的栏目：</span>
        {sections.map((sec) => (
          <button key={sec.key} className={'chip' + (hiddenSecs.includes(sec.key) ? '' : ' on')} onClick={() => toggleHidden(sec.key)}
            title={hiddenSecs.includes(sec.key) ? '点一下显示' : '点一下完全隐藏这一栏'}>
            {hiddenSecs.includes(sec.key) ? '' : '✓ '}{sec.use ? sec.label : '通用'} {sec.items.length}
          </button>
        ))}
      </div>
      <p className="hint">一张图可以同时用在几个地方，会在几个栏里都出现。把图拖到别的栏目 = 移过去；按住 ⌥（Alt）拖 = 两个栏目都放；拖到“通用” = 去掉原来的用途。手机上点开图片改“用在哪”。在某一栏里上传的会自动标上那个用途。</p>
      {list === null ? <p className="muted">加载中…</p> : sections.filter((sec) => !hiddenSecs.includes(sec.key)).map((sec) => {
        const open = !collapsed.includes(sec.key)
        return (
          <div key={sec.key} className={'asset-sec' + (open ? '' : ' closed') + (over === sec.key ? ' drop-over' : '')}
            onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-asset')) { e.preventDefault(); e.dataTransfer.dropEffect = e.altKey || e.ctrlKey ? 'copy' : 'move'; setOver(sec.key) } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(null) }}
            onDrop={(e) => dropTo(sec.key, e)}>
            <div className="asset-sec-head">
              <button className="ghost sec-toggle" onClick={() => toggleSection(sec.key)} aria-expanded={open}>
                <span className="caret">{open ? '▾' : '▸'}</span> <b>{sec.label}</b> <span className="muted small">{sec.items.length}</span>
              </button>
              {over === sec.key && <span className="small drop-hint">松手放进这一栏</span>}
              <span className="spacer" />
              <UploadButton folder="library" channels={sec.use ? [sec.use] : []} onUploaded={added} label={'上传到' + (sec.use ? sec.label : '通用')} />
              <button className="ghost small" onClick={() => toggleHidden(sec.key)} title="完全隐藏这一栏（上面“显示的栏目”里可以再打开）">隐藏</button>
            </div>
            {open && (
              <div className="grid">
                {sec.items.map((a) => {
                  const used = a.product_media.length + a.post_assets.length
                  const also = (a.channels || []).filter((u) => u !== sec.use)
                  return (
                    <div key={a.id} className="tile" onClick={() => setEdit(a)} draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-asset', JSON.stringify({ id: a.id, from: sec.key, copy: e.altKey || e.ctrlKey }))
                        e.dataTransfer.effectAllowed = 'copyMove'
                      }}>
                      <div className="tile-img"><Thumb asset={a} size={160} />{a.design && <span className="badge">成图</span>}</div>
                      <div className="small ellipsis"><b>{a.title || a.storage_key}</b></div>
                      <div className="small muted">{KIND[a.kind]} {a.width ? `${a.width}×${a.height}` : ''} {size(a.bytes)}</div>
                      <div className="small muted">{used ? `用在 ${used} 处` : '未使用'}{also.length ? ' · 也在 ' + also.map(useLabel).join('、') : ''}</div>
                    </div>
                  )
                })}
                {!sec.items.length && <p className="muted small">这一栏还没有素材。</p>}
              </div>
            )}
          </div>
        )
      })}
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
      await must(supabase.from('assets').update({ title: a.title || null, alt: a.alt || null, tags: a.tags || [], channels: a.channels || [], source: a.source || null }).eq('id', a.id))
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
        <Field label="用在哪（可多选，都不选 = 通用）" wide group>
          <UseChips value={a.channels || []} onChange={(v) => set('channels', v)} extra={asset.channels || []} />
        </Field>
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
