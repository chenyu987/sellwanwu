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

// ---------- 小部件 ----------
export function Field({ label, hint, required, children, wide, group }) {
  const Tag = group ? 'div' : 'label'
  return (
    <Tag className={'field' + (wide ? ' wide' : '')}>
      <span className="label">{label}{required && <i className="req">*</i>}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </Tag>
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

export function Thumb({ asset, size = 72 }) {
  if (!asset) return <div className="thumb empty" style={{ width: size, height: size }} />
  if (asset.kind === 'video') {
    return <video className="thumb" src={asset.url} style={{ width: size, height: size }} muted preload="metadata" />
  }
  if (asset.kind !== 'image') {
    return <div className="thumb empty" style={{ width: size, height: size }}>{asset.kind}</div>
  }
  return <img className="thumb" src={asset.url} alt={asset.alt || asset.title || ''} style={{ width: size, height: size }} loading="lazy" />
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
export function UploadButton({ folder, tags, onUploaded, label = '上传图片/视频', accept = 'image/*,video/*' }) {
  const input = useRef()
  const [progress, setProgress] = useState(null)
  async function handle(files) {
    const list = [...files]
    for (let i = 0; i < list.length; i++) {
      try {
        setProgress(`${i + 1}/${list.length} 0%`)
        const asset = await uploadFile(list[i], {
          folder, tags,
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
export function AssetPicker({ onClose, onPick, folder, exclude = [] }) {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('')
  const [list, setList] = useState([])
  const [sel, setSel] = useState([])
  async function load() {
    let query = supabase.from('assets').select('*').order('created_at', { ascending: false }).limit(200)
    if (kind) query = query.eq('kind', kind)
    if (q) query = query.or(`title.ilike.%${q.replace(/[%,()]/g, '')}%,storage_key.ilike.%${q.replace(/[%,()]/g, '')}%`)
    setList(await must(query))
  }
  useEffect(() => { load().catch((e) => toast(e.message, 'error')) }, [q, kind])
  const toggle = (a) => setSel((s) => (s.find((x) => x.id === a.id) ? s.filter((x) => x.id !== a.id) : [...s, a]))
  return (
    <Modal title="从素材库选择" onClose={onClose}
      footer={<>
        <UploadButton folder={folder} onUploaded={(a) => { setList((l) => [a, ...l]); setSel((s) => [...s, a]) }} label="上传新的" />
        <span className="spacer" />
        <button onClick={onClose}>取消</button>
        <button className="primary" disabled={!sel.length} onClick={() => { onPick(sel); onClose() }}>添加 {sel.length || ''} 个</button>
      </>}>
      <div className="filters">
        <input placeholder="搜索标题 / 路径" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">全部类型</option><option value="image">图片</option><option value="video">视频</option>
        </select>
      </div>
      <div className="grid picker">
        {list.filter((a) => !exclude.includes(a.id)).map((a) => (
          <div key={a.id} className={'tile' + (sel.find((x) => x.id === a.id) ? ' selected' : '')} onClick={() => toggle(a)}>
            <Thumb asset={a} size={110} />
            <div className="small ellipsis">{a.title || a.storage_key}</div>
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
