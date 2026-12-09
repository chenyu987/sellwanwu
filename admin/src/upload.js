import { supabase, SUPABASE_URL, SUPABASE_KEY } from './supabase'

async function callFn(body) {
  const { data: { session } } = await supabase.auth.getSession()
  const res = await fetch(`${SUPABASE_URL}/functions/v1/r2-presign`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${session?.access_token}`,
    },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `上传服务出错 (${res.status})`)
  return data
}

function guessType(file) {
  if (file.type) return file.type
  const ext = file.name.split('.').pop().toLowerCase()
  return ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
    heic: 'image/heic', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', pdf: 'application/pdf',
    glb: 'model/gltf-binary' })[ext] || 'application/octet-stream'
}

function kindOf(type) {
  if (type.startsWith('image/')) return 'image'
  if (type.startsWith('video/')) return 'video'
  if (type === 'model/gltf-binary') return 'model_3d'
  return 'document'
}

// 读图片/视频的宽高、时长
function readMeta(file, kind) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const done = (m) => { URL.revokeObjectURL(url); resolve(m) }
    if (kind === 'image') {
      const img = new Image()
      img.onload = () => done({ width: img.naturalWidth, height: img.naturalHeight })
      img.onerror = () => done({})
      img.src = url
    } else if (kind === 'video') {
      const v = document.createElement('video')
      v.preload = 'metadata'
      v.onloadedmetadata = () => done({ width: v.videoWidth, height: v.videoHeight, duration_s: Math.round(v.duration * 100) / 100 })
      v.onerror = () => done({})
      v.src = url
    } else done({})
  })
}

function put(url, file, type, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.setRequestHeader('Content-Type', type)
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`R2 拒绝了上传 (${xhr.status})`)))
    xhr.onerror = () => reject(new Error('NETWORK'))
    xhr.send(file)
  })
}

let corsTried = false

// 上传一个文件到 R2，并在素材库(assets)里建一条记录，返回这条记录
export async function uploadFile(file, { folder = 'library', title, tags = [], channels = [], source, onProgress } = {}) {
  const type = guessType(file)
  const kind = kindOf(type)
  const meta = await readMeta(file, kind)
  const sign = await callFn({ filename: file.name, contentType: type, folder })
  try {
    await put(sign.uploadUrl, file, type, onProgress)
  } catch (e) {
    // 第一次用时 bucket 可能还没允许网页直传：自动设置一次再试
    if (e.message !== 'NETWORK' || corsTried) throw e.message === 'NETWORK' ? new Error('网络错误，文件没传上去') : e
    corsTried = true
    await callFn({ action: 'setup_cors' }).catch(() => {})
    const again = await callFn({ filename: file.name, contentType: type, folder })
    await put(again.uploadUrl, file, type, onProgress).catch((e2) => {
      throw e2.message === 'NETWORK' ? new Error('上传被浏览器拦住了（R2 的 CORS 还没设置好），请告诉 Claude') : e2
    })
    sign.key = again.key; sign.publicUrl = again.publicUrl
  }
  const { data, error } = await supabase.from('assets').insert({
    kind, url: sign.publicUrl, storage_key: sign.key, mime_type: type, bytes: file.size,
    title: title || file.name.replace(/\.[^.]+$/, ''), tags, channels, source: source || null, ...meta,
  }).select().single()
  if (error) throw new Error(error.message)
  return data
}

export async function deleteFromR2(key) {
  if (!key) return
  return callFn({ action: 'delete', key }).catch(() => {})
}
