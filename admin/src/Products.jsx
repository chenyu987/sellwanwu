import { useEffect, useMemo, useState } from 'react'
import { supabase, must } from './supabase'
import { Field, ListInput, Thumb, AssetPicker, UploadButton, toast, move, addUse } from './ui'
import { go } from './App'

const STATUS = { draft: '草稿', active: '在售', archived: '归档' }
const SYNC = { pending: '等待同步', synced: '已同步', error: '同步出错', skipped: '跳过' }

export default function Products({ id }) {
  return id ? <ProductEditor key={id} id={id} /> : <ProductList />
}

// =============== 列表 ===============
function ProductList() {
  const [rows, setRows] = useState(null)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  useEffect(() => {
    let query = supabase.from('product_overview').select('*').order('title')
    if (status) query = query.eq('status', status)
    must(query).then(setRows).catch((e) => toast(e.message, 'error'))
  }, [status])
  const shown = (rows || []).filter((r) => !q || [r.title, r.handle, r.category, r.brand].join(' ').toLowerCase().includes(q.toLowerCase()))
  return (
    <section>
      <div className="bar">
        <h2>商品</h2>
        <input placeholder="搜索名称 / 编号 / 品类" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">全部状态</option>
          {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <span className="spacer" />
        <button className="primary" onClick={() => go('products/new')}>+ 新建商品</button>
      </div>
      {rows === null ? <p className="muted">加载中…</p> : (
        <table className="list">
          <thead><tr><th></th><th>商品</th><th>品类</th><th>SKU</th><th>价格 (USD)</th><th>状态</th><th>网站</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} onClick={() => go('products/' + r.id)}>
                <td><Thumb asset={r.main_image && { kind: 'image', url: r.main_image }} size={44} /></td>
                <td><b>{r.title}</b><div className="muted small">{r.handle}</div></td>
                <td className="small">{r.category}</td>
                <td>{r.variant_count}</td>
                <td>{r.min_price == null ? '—' : r.min_price === r.max_price ? r.min_price : `${r.min_price}–${r.max_price}`}</td>
                <td><span className={'pill ' + r.status}>{STATUS[r.status]}</span></td>
                <td className="small">{(r.sites || []).join(', ')}</td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={7} className="muted">没有商品</td></tr>}
          </tbody>
        </table>
      )}
    </section>
  )
}

// =============== 属性输入框（按模板） ===============
function AttrInput({ def, value, onChange }) {
  const opts = def.options || []
  switch (def.data_type) {
    case 'select':
      return (
        <select value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
          <option value="">—</option>
          {opts.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      )
    case 'multi_select': {
      const cur = Array.isArray(value) ? value : []
      return (
        <div className="checks">
          {opts.map((o) => (
            <label key={o} className="check">
              <input type="checkbox" checked={cur.includes(o)}
                onChange={(e) => onChange(e.target.checked ? [...cur, o] : cur.filter((x) => x !== o))} />{o}
            </label>
          ))}
        </div>
      )
    }
    case 'boolean':
      return (
        <select value={value === true ? 'true' : value === false ? 'false' : ''}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value === 'true')}>
          <option value="">—</option><option value="true">是</option><option value="false">否</option>
        </select>
      )
    case 'number': case 'integer':
      return (
        <input type="number" step={def.data_type === 'integer' ? 1 : 'any'} min={def.min_value ?? undefined} max={def.max_value ?? undefined}
          value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />
      )
    case 'date':
      return <input type="date" value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} />
    default:
      return <input type={def.data_type === 'url' ? 'url' : 'text'} value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} />
  }
}

const attrLabel = (d) => `${d.label_zh || d.label}${d.unit ? ` (${d.unit})` : ''}`

function cleanAttrs(values, defs) {
  const out = {}
  for (const d of defs) {
    const v = values?.[d.key]
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue
    out[d.key] = v
  }
  return out
}

function slugify(s) {
  return (s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
}

const EMPTY = {
  handle: '', title: '', title_zh: '', brand: '', category_id: '', status: 'draft', description: '',
  supplier_id: '', supplier_ref: '', tags: [], attributes: {}, origin_country: 'CN', hs_code: '', notes: '',
}
const NUM_FIELDS = ['cost', 'price', 'compare_at_price', 'weight_g', 'package_length_cm', 'package_width_cm', 'package_height_cm', 'inventory_qty']

// =============== 编辑 ===============
function ProductEditor({ id }) {
  const isNew = id === 'new'
  const [ref, setRef] = useState(null) // 品类、模板、供应商、网站
  const [p, setP] = useState(EMPTY)
  const [variants, setVariants] = useState([])
  const [removedVariants, setRemovedVariants] = useState([])
  const [media, setMedia] = useState([])
  const [sites, setSites] = useState({}) // site_id -> enabled
  const [siteRows, setSiteRows] = useState({}) // 已有 site_products 行
  const [posts, setPosts] = useState([])
  const [picker, setPicker] = useState(false)
  const [gen, setGen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [handleTouched, setHandleTouched] = useState(!isNew)

  useEffect(() => {
    (async () => {
      const [cats, defs, suppliers, siteList] = await Promise.all([
        must(supabase.from('category_paths').select('*').order('path')),
        must(supabase.from('attribute_definitions').select('*')),
        must(supabase.from('suppliers').select('id,name').order('name')),
        must(supabase.from('sites').select('id,name,slug').order('name')),
      ])
      setRef({ cats, defs, suppliers, siteList })
      if (isNew) return
      const [prod, vars, med, sp, pp] = await Promise.all([
        must(supabase.from('products').select('*').eq('id', id).single()),
        must(supabase.from('variants').select('*').eq('product_id', id).order('sort_order')),
        must(supabase.from('product_media').select('*, asset:assets(*)').eq('product_id', id).order('sort_order')),
        must(supabase.from('site_products').select('*').eq('product_id', id)),
        must(supabase.from('post_products').select('post:marketing_posts(id,title,channel,status)').eq('product_id', id)),
      ])
      setP({ ...EMPTY, ...Object.fromEntries(Object.entries(prod).map(([k, v]) => [k, v ?? EMPTY[k] ?? v])) })
      setVariants(vars)
      setMedia(med)
      setSiteRows(Object.fromEntries(sp.map((r) => [r.site_id, r])))
      setSites(Object.fromEntries(sp.map((r) => [r.site_id, r.enabled])))
      setPosts(pp.map((r) => r.post).filter(Boolean))
    })().catch((e) => toast(e.message, 'error'))
  }, [id])

  // 这个品类生效的属性（含继承）
  const defs = useMemo(() => {
    if (!ref || !p.category_id) return []
    const byId = Object.fromEntries(ref.cats.map((c) => [c.id, c]))
    const depth = {}
    let cur = byId[p.category_id], d = 0
    while (cur) { depth[cur.id] = d++; cur = byId[cur.parent_id] }
    return ref.defs.filter((x) => x.category_id in depth)
      .sort((a, b) => depth[b.category_id] - depth[a.category_id] || a.sort_order - b.sort_order || a.key.localeCompare(b.key))
  }, [ref, p.category_id])
  const productDefs = defs.filter((d) => d.level === 'product')
  const variantDefs = defs.filter((d) => d.level === 'variant')

  if (!ref || (!isNew && !p.id)) return <p className="muted">加载中…</p>

  const set = (k, v) => setP((x) => ({ ...x, [k]: v }))
  const setAttr = (k, v) => setP((x) => ({ ...x, attributes: { ...x.attributes, [k]: v } }))
  const setVar = (i, k, v) => setVariants((vs) => vs.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
  const setVarAttr = (i, k, v) => setVariants((vs) => vs.map((x, j) => (j === i ? { ...x, attributes: { ...x.attributes, [k]: v } } : x)))
  const folder = /^[a-z0-9-]+$/.test(p.handle) ? `products/${p.handle}` : 'library'

  function addVariant() {
    setVariants((vs) => [...vs, { sku: '', title: '', attributes: {}, cost_currency: 'CNY', price_currency: 'USD', _new: true }])
  }
  function removeVariant(i) {
    const v = variants[i]
    if (v.id) setRemovedVariants((r) => [...r, v.id])
    setVariants((vs) => vs.filter((_, j) => j !== i))
  }

  async function save() {
    if (!p.title || !p.handle || !p.category_id) return toast('名称、编号、品类必须填', 'error')
    if (variants.some((v) => !v.sku)) return toast('每个 SKU 都要填 SKU 编号', 'error')
    setSaving(true)
    try {
      const row = {
        handle: p.handle, title: p.title, title_zh: p.title_zh || null, brand: p.brand || null,
        category_id: p.category_id, status: p.status, description: p.description || null,
        supplier_id: p.supplier_id || null, supplier_ref: p.supplier_ref || null, tags: p.tags || [],
        attributes: cleanAttrs(p.attributes, productDefs), origin_country: p.origin_country || null,
        hs_code: p.hs_code || null, notes: p.notes || null,
      }
      const saved = isNew
        ? await must(supabase.from('products').insert(row).select().single())
        : await must(supabase.from('products').update(row).eq('id', id).select().single())
      const pid = saved.id

      // SKU：先删、再改、再加
      if (removedVariants.length) await must(supabase.from('variants').delete().in('id', removedVariants))
      const toRow = (v, i) => {
        const r = {
          product_id: pid, sku: v.sku.trim(), title: v.title || variantDefs.map((d) => v.attributes?.[d.key]).filter(Boolean).join(' / ') || null,
          attributes: cleanAttrs(v.attributes, variantDefs), cost_currency: v.cost_currency || 'CNY',
          price_currency: v.price_currency || 'USD', barcode: v.barcode || null, supplier_sku: v.supplier_sku || null, sort_order: i,
        }
        for (const f of NUM_FIELDS) r[f] = v[f] === '' || v[f] == null ? null : Number(v[f])
        return r
      }
      for (const [i, v] of variants.entries()) {
        if (v.id) await must(supabase.from('variants').update(toRow(v, i)).eq('id', v.id))
      }
      const fresh = variants.map((v, i) => [v, i]).filter(([v]) => !v.id).map(([v, i]) => toRow(v, i))
      if (fresh.length) await must(supabase.from('variants').insert(fresh))

      // 图片：整组重写（保证顺序）
      await must(supabase.from('product_media').delete().eq('product_id', pid))
      if (media.length) {
        await must(supabase.from('product_media').insert(media.map((m, i) => ({
          product_id: pid, asset_id: m.asset.id, variant_id: m.variant_id || null, alt: m.alt || null, sort_order: i,
        }))))
        await addUse(media.map((m) => m.asset), 'ecommerce') // 商品图 = 电商
      }

      // 上哪些网站
      for (const s of ref.siteList) {
        const want = !!sites[s.id]
        if (siteRows[s.id]) {
          if (siteRows[s.id].enabled !== want) await must(supabase.from('site_products').update({ enabled: want }).eq('site_id', s.id).eq('product_id', pid))
        } else if (want) {
          await must(supabase.from('site_products').insert({ site_id: s.id, product_id: pid }))
        }
      }

      toast('已保存')
      if (isNew) go('products/' + pid)
      else { // 重新读一遍，拿到新 SKU 的 id
        setRemovedVariants([])
        setVariants(await must(supabase.from('variants').select('*').eq('product_id', pid).order('sort_order')))
        const sp = await must(supabase.from('site_products').select('*').eq('product_id', pid))
        setSiteRows(Object.fromEntries(sp.map((r) => [r.site_id, r])))
      }
    } catch (e) {
      toast('保存失败：' + e.message, 'error')
    }
    setSaving(false)
  }

  async function remove() {
    if (!confirm(`删除“${p.title}”和它的全部 SKU？\n如果已经上架到网站，建议改成“归档”而不是删除。`)) return
    try {
      await must(supabase.from('products').delete().eq('id', id))
      toast('已删除'); go('products')
    } catch (e) { toast(e.message, 'error') }
  }

  return (
    <section className="editor">
      <div className="bar sticky">
        <a href="#/products">← 商品</a>
        <h2>{isNew ? '新建商品' : p.title}</h2>
        <span className="spacer" />
        {!isNew && <button className="danger" onClick={remove}>删除</button>}
        <button className="primary" disabled={saving} onClick={save}>{saving ? '保存中…' : '保存'}</button>
      </div>

      <div className="card">
        <h3>基本信息</h3>
        <div className="form">
          <Field label="英文名称" required wide>
            <input value={p.title} onChange={(e) => { set('title', e.target.value); if (!handleTouched) set('handle', slugify(e.target.value)) }} />
          </Field>
          <Field label="中文名称"><input value={p.title_zh} onChange={(e) => set('title_zh', e.target.value)} /></Field>
          <Field label="编号 handle" required hint="小写字母、数字、横线；也是网站上的网址">
            <input value={p.handle} onChange={(e) => { setHandleTouched(true); set('handle', e.target.value.toLowerCase()) }} pattern="[a-z0-9-]+" />
          </Field>
          <Field label="品类" required hint={p.category_id ? '' : '先选品类，下面会出现这个品类的属性'}>
            <select value={p.category_id} onChange={(e) => set('category_id', e.target.value)}>
              <option value="">请选择</option>
              {ref.cats.map((c) => <option key={c.id} value={c.id}>{c.path_zh}</option>)}
            </select>
          </Field>
          <Field label="状态">
            <select value={p.status} onChange={(e) => set('status', e.target.value)}>
              {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="品牌"><input value={p.brand} onChange={(e) => set('brand', e.target.value)} /></Field>
          <Field label="标签" hint="用逗号分隔"><ListInput value={p.tags} onChange={(v) => set('tags', v)} /></Field>
          <Field label="英文描述" wide><textarea rows={5} value={p.description} onChange={(e) => set('description', e.target.value)} /></Field>
        </div>
      </div>

      {p.category_id && (
        <div className="card">
          <h3>品类属性</h3>
          {productDefs.length ? (
            <div className="form">
              {productDefs.map((d) => (
                <Field key={d.id} label={attrLabel(d)} required={d.required} wide={d.data_type === 'multi_select'} group={d.data_type === 'multi_select'}>
                  <AttrInput def={d} value={p.attributes?.[d.key]} onChange={(v) => setAttr(d.key, v)} />
                </Field>
              ))}
            </div>
          ) : <p className="muted">这个品类没有商品级属性。</p>}
        </div>
      )}

      <div className="card">
        <div className="bar"><h3>SKU / 规格</h3><span className="spacer" />
          {variantDefs.some((d) => d.is_variant_option) && <button onClick={() => setGen(true)}>批量生成</button>}
          <button onClick={addVariant}>+ 加一个 SKU</button>
        </div>
        {gen && <VariantGenerator defs={variantDefs} handle={p.handle} existing={variants}
          onClose={() => setGen(false)} onAdd={(rows) => setVariants((vs) => [...vs, ...rows])} />}
        {variants.length ? (
          <div className="scroll-x">
            <table className="variants">
              <thead><tr>
                <th>SKU*</th>
                {variantDefs.map((d) => <th key={d.id}>{attrLabel(d)}{d.required && '*'}</th>)}
                <th>成本 ¥</th><th>售价 $</th><th>划线价 $</th><th>重量 g</th><th>库存</th><th>包装 长×宽×高 cm</th><th>供应商货号</th><th></th>
              </tr></thead>
              <tbody>
                {variants.map((v, i) => (
                  <tr key={v.id || 'n' + i}>
                    <td><input className="w-sku" value={v.sku} onChange={(e) => setVar(i, 'sku', e.target.value)} /></td>
                    {variantDefs.map((d) => (
                      <td key={d.id}><AttrInput def={d} value={v.attributes?.[d.key]} onChange={(x) => setVarAttr(i, d.key, x)} /></td>
                    ))}
                    {['cost', 'price', 'compare_at_price', 'weight_g', 'inventory_qty'].map((f) => (
                      <td key={f}><input className="w-num" type="number" step="any" value={v[f] ?? ''} onChange={(e) => setVar(i, f, e.target.value)}
                        placeholder={f === 'inventory_qty' ? '不追踪' : ''} /></td>
                    ))}
                    <td className="nowrap">
                      {['package_length_cm', 'package_width_cm', 'package_height_cm'].map((f) => (
                        <input key={f} className="w-xs" type="number" step="any" value={v[f] ?? ''} onChange={(e) => setVar(i, f, e.target.value)} />
                      ))}
                    </td>
                    <td><input className="w-sku" value={v.supplier_sku ?? ''} onChange={(e) => setVar(i, 'supplier_sku', e.target.value)} /></td>
                    <td className="nowrap">
                      <button className="ghost" title="复制" onClick={() => setVariants((vs) => [...vs.slice(0, i + 1), { ...v, id: undefined, sku: v.sku + '-COPY' }, ...vs.slice(i + 1)])}>⧉</button>
                      <button className="ghost" title="删除" onClick={() => removeVariant(i)}>✕</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="muted">还没有 SKU。每个能单独卖的规格（如 金属×戒圈、颜色）是一个 SKU。</p>}
      </div>

      <div className="card">
        <div className="bar"><h3>图片 / 视频</h3><span className="spacer" />
          <UploadButton folder={folder} channels={['ecommerce']} onUploaded={(a) => setMedia((m) => [...m, { asset: a }])} />
          <button onClick={() => setPicker(true)}>从素材库选</button>
        </div>
        {picker && <AssetPicker folder={folder} use="ecommerce" exclude={media.map((m) => m.asset.id)} onClose={() => setPicker(false)}
          onPick={(list) => setMedia((m) => [...m, ...list.map((a) => ({ asset: a }))])} />}
        <div className="media-list">
          {media.map((m, i) => (
            <div key={m.asset.id + i} className="media-row">
              <Thumb asset={m.asset} size={88} />
              <div className="grow">
                <div className="small muted ellipsis">{i === 0 ? '主图 · ' : ''}{m.asset.title || m.asset.storage_key}</div>
                <input placeholder="alt 文字（可空）" value={m.alt ?? ''} onChange={(e) => setMedia((ms) => ms.map((x, j) => (j === i ? { ...x, alt: e.target.value } : x)))} />
                {variants.some((v) => v.id) && (
                  <select value={m.variant_id ?? ''} onChange={(e) => setMedia((ms) => ms.map((x, j) => (j === i ? { ...x, variant_id: e.target.value || null } : x)))}>
                    <option value="">所有 SKU 通用</option>
                    {variants.filter((v) => v.id).map((v) => <option key={v.id} value={v.id}>只用于 {v.sku}</option>)}
                  </select>
                )}
              </div>
              <div className="col">
                <button className="ghost" onClick={() => setMedia((ms) => move(ms, i, -1))}>↑</button>
                <button className="ghost" onClick={() => setMedia((ms) => move(ms, i, 1))}>↓</button>
                <button className="ghost" onClick={() => setMedia((ms) => ms.filter((_, j) => j !== i))}>✕</button>
              </div>
            </div>
          ))}
          {!media.length && <p className="muted">还没有图片。第一张是主图。</p>}
        </div>
      </div>

      <div className="card">
        <h3>供应链 / 报关</h3>
        <div className="form">
          <Field label="供应商">
            <select value={p.supplier_id ?? ''} onChange={(e) => set('supplier_id', e.target.value)}>
              <option value="">—</option>
              {ref.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          <Field label="供应商款号 / 链接"><input value={p.supplier_ref ?? ''} onChange={(e) => set('supplier_ref', e.target.value)} /></Field>
          <Field label="原产国"><input value={p.origin_country ?? ''} onChange={(e) => set('origin_country', e.target.value.toUpperCase())} maxLength={2} /></Field>
          <Field label="海关编码 HS"><input value={p.hs_code ?? ''} onChange={(e) => set('hs_code', e.target.value)} /></Field>
          <Field label="内部备注" wide><textarea rows={2} value={p.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></Field>
        </div>
      </div>

      <div className="card">
        <h3>上架到网站</h3>
        {ref.siteList.map((s) => (
          <label key={s.id} className="check">
            <input type="checkbox" checked={!!sites[s.id]} onChange={(e) => setSites((x) => ({ ...x, [s.id]: e.target.checked }))} />
            {s.name}
            {siteRows[s.id] && <span className="muted small">　同步状态：{SYNC[siteRows[s.id].sync_status] || siteRows[s.id].sync_status}{siteRows[s.id].sync_error ? ' · ' + siteRows[s.id].sync_error : ''}</span>}
          </label>
        ))}
        <p className="hint">勾上后，下次同步会把这个商品推到该网站；取消勾选会在下次同步时下架。</p>
      </div>

      {!isNew && (
        <div className="card">
          <h3>提到这个商品的帖子</h3>
          {posts.length ? posts.map((x) => <div key={x.id}><a href={'#/posts/' + x.id}>{x.title || '(无标题)'}</a> <span className="muted small">{x.channel} · {x.status}</span></div>)
            : <p className="muted">还没有。在帖子页面可以勾选关联商品。</p>}
        </div>
      )}
    </section>
  )
}

// =============== 批量生成 SKU ===============
function VariantGenerator({ defs, handle, existing, onClose, onAdd }) {
  const optDefs = defs.filter((d) => d.is_variant_option)
  const [pick, setPick] = useState({})
  const [prefix, setPrefix] = useState(handle ? handle.split('-').filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 6) : 'SKU')
  const [price, setPrice] = useState('')
  const [cost, setCost] = useState('')
  const values = (d) => (d.data_type === 'select' ? pick[d.key] || [] : (pick[d.key] || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean))
  const chosen = optDefs.filter((d) => values(d).length)
  const combos = chosen.reduce((acc, d) => acc.flatMap((c) => values(d).map((v) => ({ ...c, [d.key]: v }))), [{}])
  // 规格值 -> SKU 里的短代码：14K White Gold -> 14W，Platinum -> PT，6.5 -> 6H5，Cream -> CRE
  const code = (v) => {
    const t = String(v).trim()
    const gold = t.match(/^(\d+)K (\w)\w* Gold$/i)
    if (gold) return gold[1] + gold[2].toUpperCase()
    if (/^platinum$/i.test(t)) return 'PT'
    if (/^[\d.]+$/.test(t)) return t.replace('.', 'H')
    const words = t.split(/[\s/-]+/).filter(Boolean)
    return (words.length > 1 ? words.map((w) => w[0]).join('') : t.slice(0, 3)).toUpperCase().replace(/[^A-Z0-9]/g, '')
  }
  const key = (a) => optDefs.map((d) => a?.[d.key] ?? '').join('|')
  const have = new Set(existing.map((v) => key(v.attributes)))
  const rows = chosen.length ? combos.filter((c) => !have.has(key(c))) : []

  return (
    <div className="gen">
      <p className="small muted">勾选要的规格，会生成所有组合（已存在的组合会跳过）。</p>
      {optDefs.map((d) => (
        <Field key={d.id} label={attrLabel(d)} wide group={d.data_type === 'select'}>
          {d.data_type === 'select' ? (
            <div className="checks">
              {d.options.map((o) => (
                <label key={o} className="check"><input type="checkbox" checked={(pick[d.key] || []).includes(o)}
                  onChange={(e) => setPick((p) => ({ ...p, [d.key]: e.target.checked ? [...(p[d.key] || []), o] : (p[d.key] || []).filter((x) => x !== o) }))} />{o}</label>
              ))}
            </div>
          ) : <input placeholder="用逗号分隔，如 Cream, Oatmeal, Grey" value={pick[d.key] || ''} onChange={(e) => setPick((p) => ({ ...p, [d.key]: e.target.value }))} />}
        </Field>
      ))}
      <div className="form">
        <Field label="SKU 前缀"><input value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase())} /></Field>
        <Field label="统一成本 ¥（可空）"><input type="number" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>
        <Field label="统一售价 $（可空）"><input type="number" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
      </div>
      <div className="bar">
        <span className="small">将生成 {rows.length} 个 SKU</span><span className="spacer" />
        <button onClick={onClose}>取消</button>
        <button className="primary" disabled={!rows.length} onClick={() => {
          onAdd(rows.map((a) => ({
            sku: [prefix, ...chosen.map((d) => code(a[d.key]))].join('-'),
            title: chosen.map((d) => a[d.key]).join(' / '),
            attributes: a, cost: cost || null, price: price || null, cost_currency: 'CNY', price_currency: 'USD',
          })))
          onClose()
        }}>生成</button>
      </div>
    </div>
  )
}
