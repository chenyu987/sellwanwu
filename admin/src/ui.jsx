import { useEffect, useRef, useState } from 'react'
import { supabase, must } from './supabase'
import { uploadFile } from './upload'

// ---------- 提示条 ----------
let pushToast = () => {}
export function toast(text, kind = 'ok') { pushToast({ text, kind, id: Math.random() }) }
export function Toaster() {
  const [items, setItems] = useState([])
  useEffect(() => {
    pushToast = (t) => {
      setItems((x) => [...x, t])
      setTimeout(() => setItems((x) => x.filter((i) => i.id !== t.id)), t.kind === 'error' ? 8000 : 3000)
    }
  }, [])
  return <div className="toasts">{items.map((t) => <div key={t.id} className={'toast ' + t.kind}>{t.text}</div>)}</div>
}

// ---------- 素材库栏目（文件夹，表 asset_folders，可以自己建）。assets.channels 里存栏目 key，可多选，空 = 通用 ----------
const PLATFORM_NAMES = { xiaohongshu: '小红书', wechat_moments: '朋友圈', ecommerce: '电商', wechat_official: '公众号', wechat_channels: '视频号',
  douyin: '抖音', weibo: '微博', instagram: 'Instagram', tiktok: 'TikTok', facebook: 'Facebook', pinterest: 'Pinterest',
  youtube: 'YouTube', x: 'X', email: '邮件', other: '其他' }
let folderCache = null
const folderSubs = new Set()
export async function loadFolders() {
  folderCache = await must(supabase.from('asset_folders').select('*').order('sort_order').order('created_at'))
  folderSubs.forEach((f) => f(folderCache))
  return folderCache
}
// 所有页面共用一份栏目列表；改完调 loadFolders() 大家一起更新
export function useFolders() {
  const [list, setList] = useState(folderCache || [])
  useEffect(() => {
    folderSubs.add(setList)
    if (!folderCache) loadFolders().catch((e) => toast(e.message, 'error'))
    return () => folderSubs.delete(setList)
  }, [])
  return list
}
export const useLabel = (k) => folderCache?.find((f) => f.key === k)?.name || PLATFORM_NAMES[k] || k
// 把这些素材放进某个栏目（已经在的不动）；帖子平台的栏目没有时数据库会自动建
export async function addUse(assets, use) {
  if (!use) return
  let changed = false
  for (const a of assets) {
    if ((a.channels || []).includes(use)) continue
    const channels = [...(a.channels || []), use]
    const { error } = await supabase.from('assets').update({ channels }).eq('id', a.id)
    if (!error) { a.channels = channels; changed = true }
  }
  if (changed && !folderCache?.some((f) => f.key === use)) loadFolders().catch(() => {})
}
export function UseChips({ value = [], onChange }) {
  const folders = useFolders()
  const keys = [...folders.map((f) => f.key), ...value.filter((k) => !folders.some((f) => f.key === k))]
  return (
    <div className="use-chips">
      {keys.map((k) => {
        const on = value.includes(k)
        return <button type="button" key={k} className={'chip' + (on ? ' on' : '')}
          onClick={() => onChange(on ? value.filter((x) => x !== k) : [...value, k])}>{on ? '✓ ' : ''}{useLabel(k)}</button>
      })}
      {!keys.length && <span className="small muted">还没有栏目，去素材库新建</span>}
    </div>
  )
}

// ---------- 小部件 ----------
export function Field({ label, hint, required, children, wide, group, action }) {
  const Tag = group || action ? 'div' : 'label'
  return (
    <Tag className={'field' + (wide ? ' wide' : '')}>
      <span className="label">{label}{required && <i className="req">*</i>}{action && <span className="field-action">{action}</span>}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </Tag>
  )
}

// 存图片：手机上弹出系统分享面板（选“存储图像”就进相册），电脑上直接下载
export const isPhone = () => matchMedia('(pointer: coarse)').matches && /iPhone|iPad|Android|Mobile/i.test(navigator.userAgent)
export async function saveImage(blobOrUrl, name = 'image.jpg') {
  const blob = typeof blobOrUrl === 'string'
    ? await fetch(blobOrUrl + (blobOrUrl.includes('?') ? '&' : '?') + 'dl=1').then((r) => { if (!r.ok) throw new Error('图片下载失败'); return r.blob() })
    : blobOrUrl
  const file = new File([blob], name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'image.jpg', { type: blob.type || 'image/jpeg' })
  if (isPhone() && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return 'shared' } catch (e) { if (e.name === 'AbortError') return 'cancelled' }
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file); a.download = file.name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  return 'downloaded'
}

// 一键复制
export function CopyButton({ text, label = '复制', done = '已复制', className = 'ghost small' }) {
  const [ok, setOk] = useState(false)
  const empty = !text
  return (
    <button type="button" className={className} disabled={empty} title={empty ? '没有内容' : undefined}
      onClick={() => navigator.clipboard.writeText(text).then(() => { setOk(true); toast(done); setTimeout(() => setOk(false), 1500) })}>
      {ok ? '✓ 已复制' : label}
    </button>
  )
}

// 话题标签：一个个分开的小块，回车 / 逗号 / 空格添加，× 删除，退格删最后一个
export function TagInput({ value, onChange, placeholder, suggestions = [], prefix = '#' }) {
  const [text, setText] = useState('')
  const tags = value || []
  const id = useRef('tags-' + Math.random().toString(36).slice(2)).current
  const add = (raw) => {
    const more = raw.split(/[,，\s#]+/).map((x) => x.trim()).filter(Boolean)
    if (more.length) onChange([...new Set([...tags, ...more])])
    setText('')
  }
  return (
    <div className="tag-input" onClick={(e) => e.currentTarget.querySelector('input')?.focus()}>
      {tags.map((t, i) => (
        <span key={t} className="tag">
          {prefix}{t}
          <button type="button" className="tag-x" aria-label={'删除 ' + t}
            onClick={(e) => { e.stopPropagation(); onChange(tags.filter((_, j) => j !== i)) }}>×</button>
        </span>
      ))}
      <input list={id} value={text} placeholder={tags.length ? '' : placeholder}
        onChange={(e) => (/[,，\s]$/.test(e.target.value) ? add(e.target.value) : setText(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); add(text) }
          else if (e.key === 'Backspace' && !text && tags.length) onChange(tags.slice(0, -1))
        }}
        onBlur={() => text && add(text)}
        onPaste={(e) => { const t = e.clipboardData.getData('text'); if (/[,，\s#]/.test(t.trim())) { e.preventDefault(); add(text + t) } }} />
      <datalist id={id}>{suggestions.filter((x) => !tags.includes(x)).map((x) => <option key={x} value={x} />)}</datalist>
    </div>
  )
}

// 标签：用逗号或空格分隔的文字 <-> 数组
export function ListInput({ value, onChange, placeholder }) {
  const [text, setText] = useState((value || []).join(', '))
  useEffect(() => { setText((value || []).join(', ')) }, [(value || []).join('|')])
  return (
    <input value={text} placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => onChange(text.split(/[,，\s#]+/).map((s) => s.trim()).filter(Boolean))} />
  )
}

// size 是宽；height 不给就是正方形
export function Thumb({ asset, size = 72, height }) {
  const st = { width: size, height: height ?? size }
  if (!asset) return <div className="thumb empty" style={st} />
  if (asset.kind === 'video') {
    return <video className="thumb" src={asset.url} style={st} muted preload="metadata" />
  }
  if (asset.kind !== 'image') {
    return <div className="thumb empty" style={st}>{asset.kind}</div>
  }
  return <img className="thumb" src={asset.url} alt={asset.alt || asset.title || ''} style={st} loading="lazy" />
}

export function Modal({ title, onClose, children, footer }) {
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-head"><b>{title}</b><button className="ghost" onClick={onClose}>✕</button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

// ---------- 上传按钮（可多选） ----------
export function UploadButton({ folder, tags, channels, onUploaded, label = '上传图片/视频', accept = 'image/*,video/*' }) {
  const input = useRef()
  const [progress, setProgress] = useState(null)
  async function handle(files) {
    const list = [...files]
    for (let i = 0; i < list.length; i++) {
      try {
        setProgress(`${i + 1}/${list.length} 0%`)
        const asset = await uploadFile(list[i], {
          folder, tags, channels,
          onProgress: (p) => setProgress(`${i + 1}/${list.length} ${Math.round(p * 100)}%`),
        })
        onUploaded?.(asset)
      } catch (e) {
        toast(`${list[i].name}：${e.message}`, 'error')
      }
    }
    setProgress(null)
    input.current.value = ''
  }
  return (
    <>
      <input ref={input} type="file" multiple accept={accept} hidden onChange={(e) => handle(e.target.files)} />
      <button type="button" disabled={!!progress} onClick={() => input.current.click()}>
        {progress ? `上传中 ${progress}` : label}
      </button>
    </>
  )
}

// ---------- 从素材库挑素材 ----------
export function AssetPicker({ onClose, onPick, folder, exclude = [], use }) {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('')
  const [only, setOnly] = useState(!!use) // 只看这个用途的和通用的
  const [list, setList] = useState([])
  const [sel, setSel] = useState([])
  async function load() {
    let query = supabase.from('assets').select('*').order('created_at', { ascending: false }).limit(200)
    if (kind) query = query.eq('kind', kind)
    if (use && only) query = query.or(`channels.cs.{${use}},channels.eq.{}`)
    if (q) query = query.or(`title.ilike.%${q.replace(/[%,()]/g, '')}%,storage_key.ilike.%${q.replace(/[%,()]/g, '')}%`)
    setList(await must(query))
  }
  useEffect(() => { load().catch((e) => toast(e.message, 'error')) }, [q, kind, only])
  const toggle = (a) => setSel((s) => (s.find((x) => x.id === a.id) ? s.filter((x) => x.id !== a.id) : [...s, a]))
  return (
    <Modal title="从素材库选择" onClose={onClose}
      footer={<>
        <UploadButton folder={folder} channels={use ? [use] : []} onUploaded={(a) => { setList((l) => [a, ...l]); setSel((s) => [...s, a]) }} label="上传新的" />
        <span className="spacer" />
        <button onClick={onClose}>取消</button>
        <button className="primary" disabled={!sel.length} onClick={() => { onPick(sel); onClose() }}>添加 {sel.length || ''} 个</button>
      </>}>
      <div className="filters">
        <input placeholder="搜索标题 / 路径" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">全部类型</option><option value="image">图片</option><option value="video">视频</option>
        </select>
        {use && <label className="d-check"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />只看{useLabel(use)}和通用的</label>}
      </div>
      <div className="grid picker">
        {list.filter((a) => !exclude.includes(a.id)).map((a) => (
          <div key={a.id} className={'tile' + (sel.find((x) => x.id === a.id) ? ' selected' : '')} onClick={() => toggle(a)}>
            <Thumb asset={a} size={110} />
            <div className="small ellipsis">{a.title || a.storage_key}</div>
            <div className="small muted ellipsis">{(a.channels || []).length ? a.channels.map(useLabel).join(' · ') : '通用'}</div>
          </div>
        ))}
        {!list.length && <p className="muted">素材库还是空的，点下面“上传新的”。</p>}
      </div>
    </Modal>
  )
}

// 上下移动数组里的一项
export function move(arr, i, d) {
  const j = i + d
  if (j < 0 || j >= arr.length) return arr
  const out = [...arr]; [out[i], out[j]] = [out[j], out[i]]
  return out
}
