import { createClient } from '@supabase/supabase-js'

// 这两个值是公开的（publishable key），数据安全靠数据库权限（只有管理员账号能读写）。
export const SUPABASE_URL = 'https://ewromaqbzsurhykjlncc.supabase.co'
export const SUPABASE_KEY = 'sb_publishable_kC2aPP1NcwF5KIzKcS77QQ_LlLeNd-4'

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY)

// 把 Supabase 错误变成一句中文
export function errText(error) {
  if (!error) return ''
  const m = error.message || String(error)
  if (/duplicate key.*handle/.test(m)) return '这个商品编号（handle）已经有了，换一个'
  if (/duplicate key.*sku/.test(m)) return 'SKU 重复了：' + (error.details || m)
  if (/violates foreign key.*assets/.test(m)) return '这个素材还被商品或帖子用着，先去掉关联再删'
  if (/row-level security/.test(m)) return '没有权限（账号还不是管理员）'
  return m
}

// 把一次查询的结果拿出来，出错就抛
export async function must(promise) {
  const { data, error } = await promise
  if (error) throw new Error(errText(error))
  return data
}
