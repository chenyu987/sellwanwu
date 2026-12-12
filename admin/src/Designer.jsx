// 在素材图上加文字，做成能直接发的图（小红书 3:4 等）。
// 成图存回素材库：derived_from = 底图，design = 图层设置（之后能再改）。
import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase, must } from './supabase'
import { uploadFile, deleteFromR2 } from './upload'
import { Field, toast, saveImage, isPhone, UseChips } from './ui'
import { go } from './App'

const BASE = 1080 // 字号等都按 1080 宽来记，换比例/尺寸时按比例缩放

export const RATIOS = {
  '3:4': { label: '3:4 竖图（小红书推荐）', w: 1080, h: 1440 },
  '1:1': { label: '1:1 方图', w: 1080, h: 1080 },
  '9:16': { label: '9:16 全屏', w: 1080, h: 1920 },
  '4:3': { label: '4:3 横图', w: 1440, h: 1080 },
  orig: { label: '原图比例' },
}

export const FONTS = {
  sans: { label: '黑体（苹方）', css: '"PingFang SC","Hiragino Sans GB","Noto Sans SC","Microsoft YaHei",sans-serif' },
  serif: { label: '宋体', css: '"Songti SC","STSong","Noto Serif SC","SimSun",serif' },
  kai: { label: '楷体', css: '"Kaiti SC","STKaiti","KaiTi","BiauKai",serif' },
  round: { label: '圆体', css: '"Yuanti SC","STYuanti","PingFang SC",sans-serif' },
  hand: { label: '手写（翩翩体）', css: '"HanziPen SC","Hannotate SC","Kaiti SC",cursive' },
  en_sans: { label: 'English Sans', css: '"Helvetica Neue",Helvetica,Arial,sans-serif' },
  en_serif: { label: 'English Serif', css: 'Georgia,"Times New Roman",serif' },
  impact: { label: 'Impact 粗标题', css: 'Impact,"Arial Black","PingFang SC",sans-serif' },
}

const LAYER = {
  text: '双击这里改文字', x: 0.5, y: 0.5, font: 'sans', size: 72, weight: 700, italic: false,
  color: '#ffffff', align: 'center', lineHeight: 1.25, letterSpacing: 0, maxWidth: 0.86,
  stroke: null, shadow: false, bg: null, rotate: 0, opacity: 1,
}

// 样式模板：点一下套在选中的文字上（没选就新加一条）
export const PRESETS = [
  { name: '白字黑边大标题', s: { font: 'sans', size: 110, weight: 900, color: '#ffffff', stroke: { color: '#111111', width: 8 }, shadow: false, bg: null, letterSpacing: 2 } },
  { name: '黄底黑字', s: { font: 'sans', size: 64, weight: 800, color: '#111111', stroke: null, shadow: false, bg: { color: '#ffe14d', opacity: 1, pad: 18, radius: 10 } } },
  { name: '红色标签', s: { font: 'sans', size: 46, weight: 700, color: '#ffffff', stroke: null, shadow: false, bg: { color: '#ff2442', opacity: 1, pad: 16, radius: 999 } } },
  { name: '白色卡片', s: { font: 'sans', size: 42, weight: 500, color: '#1d1d1b', stroke: null, shadow: false, lineHeight: 1.5, bg: { color: '#ffffff', opacity: 0.88, pad: 28, radius: 18 } } },
  { name: '半透明黑条', s: { font: 'sans', size: 52, weight: 600, color: '#ffffff', stroke: null, shadow: false, bg: { color: '#000000', opacity: 0.55, pad: 18, radius: 6 } } },
  { name: '阴影白字', s: { font: 'sans', size: 80, weight: 800, color: '#ffffff', stroke: null, shadow: true, bg: null } },
  { name: '宋体留白', s: { font: 'serif', size: 68, weight: 600, color: '#ffffff', stroke: null, shadow: true, bg: null, letterSpacing: 10 } },
  { name: '手写感', s: { font: 'hand', size: 72, weight: 400, color: '#ffffff', stroke: null, shadow: true, bg: null } },
  { name: '冰蓝描边', s: { font: 'round', size: 96, weight: 800, color: '#e8f6ff', stroke: { color: '#1b6fd6', width: 10 }, shadow: false, bg: null } },
  { name: '英文杂志', s: { font: 'en_serif', size: 120, weight: 700, italic: true, color: '#ffffff', stroke: null, shadow: true, bg: null, letterSpacing: 0 } },
]

const uid = () => Math.random().toString(36).slice(2, 9)
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))

function canvasSize(design, img) {
  const r = RATIOS[design.ratio]
  if (r?.w) return { W: r.w, H: r.h }
  if (!img) return { W: 1080, H: 1440 }
  const s = Math.min(1, 2160 / Math.max(img.naturalWidth, img.naturalHeight))
  return { W: Math.round(img.naturalWidth * s), H: Math.round(img.naturalHeight * s) }
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, h / 2, w / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath()
}

// 带字距的宽度
function measure(ctx, s, ls) { return ctx.measureText(s).width + (s.length > 1 ? ls * (s.length - 1) : 0) }

// 按最大宽度自动换行（中文按字，英文尽量按词）
function wrap(ctx, text, maxW, ls) {
  const out = []
  for (const para of String(text).split('\n')) {
    if (!para) { out.push(''); continue }
    const tokens = para.match(/[A-Za-z0-9'’\-.,!?]+\s*|\s+|./gu) || []
    let line = ''
    for (const t of tokens) {
      if (!line || measure(ctx, line + t, ls) <= maxW) { line += t; continue }
      if (measure(ctx, t, ls) > maxW) { // 一个词比整行还长：按字拆
        for (const ch of t) {
          if (line && measure(ctx, line + ch, ls) > maxW) { out.push(line.trimEnd()); line = '' }
          line += ch
        }
        continue
      }
      out.push(line.trimEnd()); line = t.trimStart()
    }
    out.push(line.trimEnd())
  }
  return out
}

function drawLine(ctx, s, x, y, ls, mode) {
  const fn = mode === 'stroke' ? 'strokeText' : 'fillText'
  if (!ls) return ctx[fn](s, x, y)
  for (const ch of s) { ctx[fn](ch, x, y); x += ctx.measureText(ch).width + ls }
}

// 画一整张图；返回每个文字图层的范围（拖动时点选用）
export function render(ctx, img, design, { selected } = {}) {
  const { W, H } = canvasSize(design, img)
  const k = W / BASE
  ctx.canvas.width = W; ctx.canvas.height = H
  ctx.clearRect(0, 0, W, H)
  ctx.fillStyle = '#ddd'; ctx.fillRect(0, 0, W, H)

  if (img) { // 底图：铺满画布（cover），可调位置和放大
    const f = design.fit || {}
    const zoom = f.zoom || 1
    const s = Math.max(W / img.naturalWidth, H / img.naturalHeight) * zoom
    const dw = img.naturalWidth * s, dh = img.naturalHeight * s
    ctx.drawImage(img, (W - dw) * (f.x ?? 0.5), (H - dh) * (f.y ?? 0.5), dw, dh)
  }

  const ov = design.overlay || {}
  if (ov.kind && ov.kind !== 'none') { // 压暗，让字更清楚
    const a = ov.strength ?? 0.4
    if (ov.kind === 'dim') { ctx.fillStyle = `rgba(0,0,0,${a})`; ctx.fillRect(0, 0, W, H) } else {
      const top = ov.kind === 'top'
      const g = ctx.createLinearGradient(0, top ? 0 : H, 0, top ? H * 0.55 : H * 0.45)
      g.addColorStop(0, `rgba(0,0,0,${a * 1.6})`); g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
    }
  }

  const boxes = []
  for (const L of design.layers) {
    const size = L.size * k, ls = (L.letterSpacing || 0) * k
    ctx.save()
    ctx.font = `${L.italic ? 'italic ' : ''}${L.weight} ${size}px ${FONTS[L.font]?.css || FONTS.sans.css}`
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left'
    const lines = wrap(ctx, L.text || ' ', (L.maxWidth || 0.86) * W, ls)
    const lh = size * (L.lineHeight || 1.25)
    const widths = lines.map((s) => measure(ctx, s, ls))
    const bw = Math.max(1, ...widths), bh = lh * lines.length
    const pad = L.bg ? (L.bg.pad ?? 16) * k : 0
    const cx = L.x * W, cy = L.y * H
    ctx.translate(cx, cy); ctx.rotate(((L.rotate || 0) * Math.PI) / 180)
    ctx.globalAlpha = L.opacity ?? 1

    if (L.bg) {
      ctx.fillStyle = hexA(L.bg.color, L.bg.opacity ?? 1)
      roundRect(ctx, -bw / 2 - pad, -bh / 2 - pad, bw + pad * 2, bh + pad * 2, (L.bg.radius ?? 8) * k)
      ctx.fill()
    }
    lines.forEach((s, i) => {
      const x = L.align === 'left' ? -bw / 2 : L.align === 'right' ? bw / 2 - widths[i] : -widths[i] / 2
      const y = -bh / 2 + lh * (i + 0.5)
      if (L.stroke?.width) {
        ctx.strokeStyle = L.stroke.color; ctx.lineWidth = L.stroke.width * k * 2; ctx.lineJoin = 'round'
        drawLine(ctx, s, x, y, ls, 'stroke')
      }
      if (L.shadow) { ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = size * 0.18; ctx.shadowOffsetY = size * 0.05 }
      ctx.fillStyle = L.color
      drawLine(ctx, s, x, y, ls, 'fill')
      ctx.shadowColor = 'transparent'
    })
    if (selected === L.id) {
      ctx.globalAlpha = 1
      ctx.setLineDash([10 * k, 8 * k]); ctx.lineWidth = 3 * k; ctx.strokeStyle = '#2f9bff'
      ctx.strokeRect(-bw / 2 - pad - 8 * k, -bh / 2 - pad - 8 * k, bw + pad * 2 + 16 * k, bh + pad * 2 + 16 * k)
    }
    ctx.restore()
    boxes.push({ id: L.id, cx, cy, hw: bw / 2 + pad + 10 * k, hh: bh / 2 + pad + 10 * k, rot: L.rotate || 0 })
  }
  return boxes
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous' // 要能导出画布，R2 已允许跨域
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('底图加载不了：' + url))
    img.src = url + (url.includes('?') ? '&' : '?') + 'cors=1' // 避开没带跨域头的浏览器缓存
  })
}

export default function Designer({ id }) {
  const [asset, setAsset] = useState(null) // 正在编辑的成图（再次编辑时）
  const [base, setBase] = useState(null) // 底图素材
  const [img, setImg] = useState(null)
  const [design, setDesign] = useState(null)
  const [sel, setSel] = useState(null)
  const [title, setTitle] = useState('')
  const [uses, setUses] = useState(['xiaohongshu'])
  const [saving, setSaving] = useState(false)
  const canvas = useRef(null)
  const boxes = useRef([])
  const drag = useRef(null)
  const history = useRef({ past: [], skip: false })

  useEffect(() => {
    (async () => {
      const a = await must(supabase.from('assets').select('*').eq('id', id).single())
      let b = a
      if (a.design && a.derived_from) {
        b = await must(supabase.from('assets').select('*').eq('id', a.derived_from).single())
        setAsset(a); setDesign(a.design); setTitle(a.title || ''); setUses(a.channels || [])
      } else {
        const first = { ...LAYER, id: uid(), y: 0.2, text: '在这里写标题', ...PRESETS[0].s }
        setDesign({ ratio: '3:4', fit: { x: 0.5, y: 0.5, zoom: 1 }, overlay: { kind: 'none', strength: 0.35 }, layers: [first] })
        setSel(first.id)
        setTitle((a.title || '图') + ' · 成图')
      }
      setBase(b)
      setImg(await loadImage(b.url))
    })().catch((e) => toast(e.message, 'error'))
  }, [id])

  // 每次改动都重画
  useEffect(() => {
    if (!design || !canvas.current) return
    boxes.current = render(canvas.current.getContext('2d'), img, design, { selected: sel })
  }, [design, img, sel])

  // 字体是系统字体，第一次用时可能晚一点才加载好：加载完再画一次
  useEffect(() => {
    document.fonts?.ready.then(() => design && canvas.current && (boxes.current = render(canvas.current.getContext('2d'), img, design, { selected: sel })))
  }, [img])

  function update(fn, { record = true } = {}) {
    setDesign((d) => {
      if (record) history.current.past = [...history.current.past.slice(-49), d]
      return fn(d)
    })
  }
  const undo = () => {
    const prev = history.current.past.pop()
    if (prev) setDesign(prev)
  }
  const layer = design?.layers.find((l) => l.id === sel)
  const setL = (patch, opts) => update((d) => ({ ...d, layers: d.layers.map((l) => (l.id === sel ? { ...l, ...patch } : l)) }), opts)
  const setD = (patch) => update((d) => ({ ...d, ...patch }))

  function addLayer(style = {}) {
    const L = { ...LAYER, id: uid(), text: '新的文字', y: clamp(0.3 + (design.layers.length % 5) * 0.12, 0.1, 0.9), ...style }
    update((d) => ({ ...d, layers: [...d.layers, L] })); setSel(L.id)
  }
  function applyPreset(p) {
    if (!layer) return addLayer({ ...p.s, text: p.name })
    setL({ stroke: null, bg: null, shadow: false, italic: false, letterSpacing: 0, lineHeight: 1.25, ...p.s })
  }
  function removeLayer() {
    update((d) => ({ ...d, layers: d.layers.filter((l) => l.id !== sel) })); setSel(null)
  }
  function dupLayer() {
    const L = { ...layer, id: uid(), y: clamp(layer.y + 0.06, 0, 1) }
    update((d) => ({ ...d, layers: [...d.layers, L] })); setSel(L.id)
  }
  function moveLayer(dir) {
    update((d) => {
      const i = d.layers.findIndex((l) => l.id === sel), j = i + dir
      if (j < 0 || j >= d.layers.length) return d
      const ls = [...d.layers];[ls[i], ls[j]] = [ls[j], ls[i]]
      return { ...d, layers: ls }
    })
  }

  // ---- 画布上拖动文字 ----
  function toCanvas(e) {
    const r = canvas.current.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * canvas.current.width, y: ((e.clientY - r.top) / r.height) * canvas.current.height }
  }
  function hit(pt) {
    for (const b of [...boxes.current].reverse()) {
      const a = (-b.rot * Math.PI) / 180, dx = pt.x - b.cx, dy = pt.y - b.cy
      const x = dx * Math.cos(a) - dy * Math.sin(a), y = dx * Math.sin(a) + dy * Math.cos(a)
      if (Math.abs(x) <= b.hw && Math.abs(y) <= b.hh) return b.id
    }
    return null
  }
  function onDown(e) {
    const pt = toCanvas(e), h = hit(pt)
    setSel(h)
    if (!h) return
    const L = design.layers.find((l) => l.id === h)
    drag.current = { id: h, start: pt, x: L.x, y: L.y, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function onMove(e) {
    const d = drag.current
    if (!d) return
    const pt = toCanvas(e), W = canvas.current.width, H = canvas.current.height
    let x = d.x + (pt.x - d.start.x) / W, y = d.y + (pt.y - d.start.y) / H
    if (Math.abs(x - 0.5) < 0.012) x = 0.5 // 靠近中线自动吸附
    if (Math.abs(y - 0.5) < 0.012) y = 0.5
    if (!d.moved) { history.current.past.push(design); d.moved = true }
    setDesign((ds) => ({ ...ds, layers: ds.layers.map((l) => (l.id === d.id ? { ...l, x: clamp(x, 0, 1), y: clamp(y, 0, 1) } : l)) }))
  }
  const onUp = () => { drag.current = null }

  // 键盘：方向键微调、Delete 删除、⌘Z 撤销
  useEffect(() => {
    const on = (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return
      if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); undo(); return }
      if (!sel) return
      const step = e.shiftKey ? 0.02 : 0.004
      const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
      if (mv) { e.preventDefault(); setL({ x: clamp(layer.x + mv[0], 0, 1), y: clamp(layer.y + mv[1], 0, 1) }) }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeLayer() }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  })

  // ---- 导出 ----
  function exportBlob() {
    const c = document.createElement('canvas')
    render(c.getContext('2d'), img, design)
    return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('导出失败'))), 'image/jpeg', 0.92))
  }
  async function download() {
    try {
      const r = await saveImage(await exportBlob(), (title || 'image') + '.jpg')
      if (r === 'downloaded') toast('已下载')
    } catch (e) { toast(e.message, 'error') }
  }
  async function save(asNew) {
    setSaving(true)
    try {
      const blob = await exportBlob()
      const file = new File([blob], (title || 'design') + '.jpg', { type: 'image/jpeg' })
      const fresh = await uploadFile(file, {
        folder: 'library', title: title || null,
        tags: [...new Set([...(asset?.tags || []), '成图'])], channels: uses,
        source: `在「${base.title || '素材'}」上加字`,
      })
      if (asset && !asNew) { // 覆盖：把新文件换到原来那条上（帖子里引用的还是同一条），删掉旧文件
        // 先删掉上传时新建的那条（文件留着），再把文件地址换到原来那条上（storage_key 不能重复）
        await must(supabase.from('assets').delete().eq('id', fresh.id))
        try {
          await must(supabase.from('assets').update({
            url: fresh.url, storage_key: fresh.storage_key, bytes: fresh.bytes, width: fresh.width, height: fresh.height,
            title: title || null, design, channels: uses,
          }).eq('id', asset.id))
        } catch (e) { await deleteFromR2(fresh.storage_key); throw e }
        await deleteFromR2(asset.storage_key)
        setAsset({ ...asset, ...fresh, id: asset.id, design })
        toast('已更新这张成图')
      } else {
        await must(supabase.from('assets').update({ derived_from: base.id, design }).eq('id', fresh.id))
        toast('已存进素材库')
        go('design/' + fresh.id)
      }
    } catch (e) { toast(e.message, 'error') }
    setSaving(false)
  }

  const fontsAvailable = useMemo(() => Object.fromEntries(Object.entries(FONTS).map(([k, f]) => {
    const first = f.css.split(',')[0]
    return [k, !document.fonts?.check || document.fonts.check(`20px ${first}`)]
  })), [])

  if (!design || !base) return <p className="muted">加载中…</p>
  return (
    <section className="designer">
      <div className="bar sticky">
        <a href="#/assets">← 素材库</a>
        <h2>{asset ? '编辑成图' : '加文字'}</h2>
        <input className="d-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="成图标题" />
        <span className="spacer" />
        <button onClick={undo} title="⌘Z">撤销</button>
        <button onClick={download}>{isPhone() ? '存到手机' : '下载 JPG'}</button>
        {asset && <button disabled={saving} onClick={() => save(true)}>另存一张</button>}
        <button className="primary" disabled={saving || !img} onClick={() => save(false)}>{saving ? '保存中…' : asset ? '保存' : '存进素材库'}</button>
      </div>

      <div className="d-wrap">
        <div className="d-stage">
          <canvas ref={canvas} className="d-canvas" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
            onDoubleClick={() => document.querySelector('.d-text')?.focus()} />
          {!img && <div className="d-loading">底图加载中…（大图要几秒）</div>}
          <div className="small muted">拖动文字摆位置（靠近中线会自动对齐）；方向键微调，按住 Shift 走大步；Delete 删除。</div>
        </div>

        <div className="d-panel">
          <div className="card">
            <h3>画布</h3>
            <div className="form">
              <Field label="放在哪些栏目（可多选）" wide group>
                <UseChips value={uses} onChange={setUses} />
              </Field>
              <Field label="比例 / 尺寸">
                <select value={design.ratio} onChange={(e) => setD({ ratio: e.target.value })}>
                  {Object.entries(RATIOS).map(([k, r]) => <option key={k} value={k}>{r.label}{r.w ? ` ${r.w}×${r.h}` : ''}</option>)}
                </select>
              </Field>
              <Field label="压暗（让字更清楚）">
                <select value={design.overlay?.kind || 'none'} onChange={(e) => setD({ overlay: { ...design.overlay, kind: e.target.value } })}>
                  <option value="none">不压暗</option><option value="dim">整体压暗</option>
                  <option value="top">上方渐变</option><option value="bottom">下方渐变</option>
                </select>
              </Field>
              {design.overlay?.kind !== 'none' && <Slider label="压暗程度" min={0.05} max={0.8} step={0.05} value={design.overlay.strength ?? 0.35}
                onChange={(v) => setD({ overlay: { ...design.overlay, strength: v } })} fmt={(v) => Math.round(v * 100) + '%'} />}
              <Slider label="图片左右" min={0} max={1} step={0.01} value={design.fit?.x ?? 0.5} onChange={(v) => setD({ fit: { ...design.fit, x: v } })} fmt={(v) => Math.round(v * 100) + '%'} />
              <Slider label="图片上下" min={0} max={1} step={0.01} value={design.fit?.y ?? 0.5} onChange={(v) => setD({ fit: { ...design.fit, y: v } })} fmt={(v) => Math.round(v * 100) + '%'} />
              <Slider label="图片放大" min={1} max={3} step={0.05} value={design.fit?.zoom ?? 1} onChange={(v) => setD({ fit: { ...design.fit, zoom: v } })} fmt={(v) => v.toFixed(2) + '×'} />
            </div>
          </div>

          <div className="card">
            <h3>样式模板 <span className="small muted">点一下套在选中的文字上</span></h3>
            <div className="d-presets">
              {PRESETS.map((p) => <button key={p.name} onClick={() => applyPreset(p)} style={presetStyle(p.s)}>{p.name}</button>)}
            </div>
          </div>

          <div className="card">
            <h3>文字 <span className="spacer" /><button className="small" onClick={() => addLayer()}>+ 加一段文字</button></h3>
            <div className="d-layers">
              {design.layers.map((l, i) => (
                <div key={l.id} className={'d-layer' + (l.id === sel ? ' on' : '')} onClick={() => setSel(l.id)}>
                  <span className="muted small">{i + 1}</span> <span className="ellipsis">{l.text.split('\n')[0] || '（空）'}</span>
                </div>
              ))}
              {!design.layers.length && <p className="small muted">还没有文字，点上面“加一段文字”或某个样式模板。</p>}
            </div>
          </div>

          {layer && (
            <div className="card">
              <h3>选中的文字 <span className="spacer" />
                <button className="ghost small" onClick={() => moveLayer(-1)} title="往下一层">下移</button>
                <button className="ghost small" onClick={() => moveLayer(1)} title="往上一层">上移</button>
                <button className="ghost small" onClick={dupLayer}>复制</button>
                <button className="ghost small danger" onClick={removeLayer}>删除</button>
              </h3>
              <div className="form">
                <Field label="文字（回车换行）" wide>
                  <textarea className="d-text" rows={3} value={layer.text} onChange={(e) => setL({ text: e.target.value })} />
                </Field>
                <Field label="字体">
                  <select value={layer.font} onChange={(e) => setL({ font: e.target.value })}>
                    {Object.entries(FONTS).map(([k, f]) => <option key={k} value={k}>{f.label}{fontsAvailable[k] ? '' : '（本机没有，会用替代字体）'}</option>)}
                  </select>
                </Field>
                <Field label="粗细">
                  <select value={layer.weight} onChange={(e) => setL({ weight: +e.target.value })}>
                    {[[300, '细'], [400, '常规'], [500, '中'], [600, '半粗'], [700, '粗'], [800, '特粗'], [900, '最粗']].map(([v, n]) => <option key={v} value={v}>{n}</option>)}
                  </select>
                </Field>
                <Slider label="字号" min={16} max={240} step={1} value={layer.size} onChange={(v) => setL({ size: v })} fmt={(v) => v} />
                <Field label="颜色" group>
                  <div className="d-row">
                    <input type="color" value={layer.color} onChange={(e) => setL({ color: e.target.value })} />
                    {['#ffffff', '#111111', '#ff2442', '#ffe14d', '#1b6fd6', '#2f5d50'].map((c) => (
                      <button key={c} className="d-swatch" style={{ background: c }} onClick={() => setL({ color: c })} aria-label={c} />
                    ))}
                    <label className="d-check"><input type="checkbox" checked={layer.italic} onChange={(e) => setL({ italic: e.target.checked })} />斜体</label>
                  </div>
                </Field>
                <Field label="对齐" group>
                  <div className="d-row">
                    {[['left', '左'], ['center', '中'], ['right', '右']].map(([v, n]) => (
                      <button key={v} className={layer.align === v ? 'on' : ''} onClick={() => setL({ align: v })}>{n}</button>
                    ))}
                  </div>
                </Field>
                <Field label="快速摆放" group>
                  <div className="d-grid9">
                    {[0.12, 0.5, 0.88].flatMap((y) => [0.2, 0.5, 0.8].map((x) => (
                      <button key={x + '-' + y} onClick={() => setL({ x, y, align: x < 0.5 ? 'left' : x > 0.5 ? 'right' : 'center' })} title="放到这里" />
                    )))}
                  </div>
                </Field>
                <Slider label="行距" min={0.9} max={2.2} step={0.05} value={layer.lineHeight} onChange={(v) => setL({ lineHeight: v })} fmt={(v) => v.toFixed(2)} />
                <Slider label="字距" min={-4} max={40} step={1} value={layer.letterSpacing || 0} onChange={(v) => setL({ letterSpacing: v })} fmt={(v) => v} />
                <Slider label="最大宽度（超出自动换行）" min={0.2} max={1} step={0.01} value={layer.maxWidth} onChange={(v) => setL({ maxWidth: v })} fmt={(v) => Math.round(v * 100) + '%'} />
                <Slider label="旋转" min={-45} max={45} step={1} value={layer.rotate || 0} onChange={(v) => setL({ rotate: v })} fmt={(v) => v + '°'} />
                <Slider label="不透明度" min={0.1} max={1} step={0.05} value={layer.opacity ?? 1} onChange={(v) => setL({ opacity: v })} fmt={(v) => Math.round(v * 100) + '%'} />

                <Field label="描边" group>
                  <div className="d-row">
                    <label className="d-check"><input type="checkbox" checked={!!layer.stroke} onChange={(e) => setL({ stroke: e.target.checked ? { color: '#111111', width: 6 } : null })} />描边</label>
                    {layer.stroke && <>
                      <input type="color" value={layer.stroke.color} onChange={(e) => setL({ stroke: { ...layer.stroke, color: e.target.value } })} />
                      <input type="range" min={1} max={24} value={layer.stroke.width} onChange={(e) => setL({ stroke: { ...layer.stroke, width: +e.target.value } })} />
                    </>}
                    <label className="d-check"><input type="checkbox" checked={!!layer.shadow} onChange={(e) => setL({ shadow: e.target.checked })} />阴影</label>
                  </div>
                </Field>
                <Field label="底色块" group>
                  <div className="d-row">
                    <label className="d-check"><input type="checkbox" checked={!!layer.bg} onChange={(e) => setL({ bg: e.target.checked ? { color: '#000000', opacity: 0.55, pad: 18, radius: 8 } : null })} />加底色</label>
                    {layer.bg && <>
                      <input type="color" value={layer.bg.color} onChange={(e) => setL({ bg: { ...layer.bg, color: e.target.value } })} />
                      <span className="small muted">透明</span><input type="range" min={0.1} max={1} step={0.05} value={layer.bg.opacity} onChange={(e) => setL({ bg: { ...layer.bg, opacity: +e.target.value } })} />
                      <span className="small muted">留白</span><input type="range" min={0} max={60} value={layer.bg.pad} onChange={(e) => setL({ bg: { ...layer.bg, pad: +e.target.value } })} />
                      <span className="small muted">圆角</span><input type="range" min={0} max={80} value={Math.min(layer.bg.radius, 80)} onChange={(e) => setL({ bg: { ...layer.bg, radius: +e.target.value } })} />
                    </>}
                  </div>
                </Field>
              </div>
            </div>
          )}
          <p className="small muted">底图：{base.title}（{base.width}×{base.height}）。存的是 JPG，在素材库里带“成图”标签；以后点开这张还能再改文字。</p>
        </div>
      </div>
    </section>
  )
}

function Slider({ label, value, onChange, fmt, ...r }) {
  return (
    <Field label={<>{label} <b className="d-val">{fmt ? fmt(value) : value}</b></>}>
      <input type="range" value={value} onChange={(e) => onChange(+e.target.value)} {...r} />
    </Field>
  )
}

function presetStyle(s) {
  return {
    fontFamily: FONTS[s.font]?.css, fontWeight: s.weight, fontStyle: s.italic ? 'italic' : undefined,
    color: s.color, background: s.bg ? hexA(s.bg.color, s.bg.opacity) : '#8a9aa6',
    WebkitTextStroke: s.stroke ? `1px ${s.stroke.color}` : undefined,
    textShadow: s.shadow ? '0 1px 3px rgba(0,0,0,.6)' : undefined,
    borderRadius: s.bg?.radius > 100 ? 99 : 6, letterSpacing: s.letterSpacing ? 1 : undefined,
  }
}
