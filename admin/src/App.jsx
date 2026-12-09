import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { Toaster } from './ui'
import Products from './Products'
import Posts from './Posts'
import Assets from './Assets'
import Designer from './Designer'

// 简单的 # 路由：#/products、#/products/<id>、#/posts/new ...
function useRoute() {
  const get = () => (window.location.hash.replace(/^#\/?/, '') || 'products').split('/')
  const [route, setRoute] = useState(get)
  useEffect(() => {
    const on = () => setRoute(get())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return route
}

export function go(path) { window.location.hash = '#/' + path }

function Login() {
  const [mode, setMode] = useState('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true); setMsg('')
    const redirect = window.location.origin + window.location.pathname
    const { error } =
      mode === 'login' ? await supabase.auth.signInWithPassword({ email, password })
      : mode === 'signup' ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: redirect } })
      : await supabase.auth.resetPasswordForEmail(email, { redirectTo: redirect })
    setBusy(false)
    if (error) {
      setMsg(/Invalid login/.test(error.message) ? '邮箱或密码不对' :
             /not confirmed/.test(error.message) ? '邮箱还没确认：去邮箱点一下确认链接' : error.message)
    } else if (mode === 'signup') {
      setMsg('注册好了。去邮箱点确认链接（如果打开后显示打不开的页面也没关系），然后回来登录。')
      setMode('login')
    } else if (mode === 'reset') {
      setMsg('重置密码的邮件已发出，点邮件里的链接后回到这里设置新密码。')
    }
  }

  return (
    <div className="login">
      <form onSubmit={submit} className="card">
        <img className="login-logo" src="./logo.svg" alt="" />
        <h1>商品总库 · 管理</h1>
        <label>邮箱<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
        {mode !== 'reset' && (
          <label>密码<input type="password" required minLength={8} value={password}
            onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} /></label>
        )}
        <button className="primary" disabled={busy}>
          {mode === 'login' ? '登录' : mode === 'signup' ? '注册' : '发送重置邮件'}
        </button>
        {msg && <p className="note">{msg}</p>}
        <p className="muted small">
          {mode !== 'login' && <a onClick={() => setMode('login')}>返回登录</a>}
          {mode === 'login' && <><a onClick={() => setMode('signup')}>第一次用？注册</a> · <a onClick={() => setMode('reset')}>忘记密码</a></>}
        </p>
      </form>
    </div>
  )
}

function SetPassword({ onDone }) {
  const [pw, setPw] = useState('')
  const [msg, setMsg] = useState('')
  return (
    <div className="login">
      <form className="card" onSubmit={async (e) => {
        e.preventDefault()
        const { error } = await supabase.auth.updateUser({ password: pw })
        if (error) setMsg(error.message); else onDone()
      }}>
        <h1>设置新密码</h1>
        <label>新密码<input type="password" minLength={8} required value={pw} onChange={(e) => setPw(e.target.value)} /></label>
        <button className="primary">保存</button>
        {msg && <p className="note">{msg}</p>}
      </form>
    </div>
  )
}

export default function App() {
  const [session, setSession] = useState(undefined)
  const [isAdmin, setIsAdmin] = useState(undefined)
  const [recovery, setRecovery] = useState(false)
  const route = useRoute()

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true)
      setSession(s)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!session) { setIsAdmin(undefined); return }
    supabase.rpc('is_admin').then(({ data }) => setIsAdmin(data === true))
  }, [session?.user?.id])

  if (session === undefined) return <div className="center muted">加载中…</div>
  if (recovery && session) return <SetPassword onDone={() => setRecovery(false)} />
  if (!session) return <Login />
  if (isAdmin === undefined) return <div className="center muted">加载中…</div>
  if (!isAdmin) {
    return (
      <div className="login">
        <div className="card">
          <h1>还没有管理权限</h1>
          <p>账号 <b>{session.user.email}</b> 已经登录，但还没被加为管理员。</p>
          <p>在项目里跟 Claude 说一声“我注册好了”，它会把这个账号加进去，然后刷新本页。</p>
          <button onClick={() => supabase.auth.signOut()}>退出</button>
        </div>
      </div>
    )
  }

  const [section, id] = route
  const tabs = [['products', '商品'], ['posts', '帖子'], ['assets', '素材库']]
  return (
    <>
      <header className="top">
        <b className="brand"><img src="./logo.svg" alt="" />商品总库</b>
        <nav>
          {tabs.map(([k, label]) => (
            <a key={k} href={'#/' + k} className={section === k || (k === 'assets' && section === 'design') ? 'active' : ''}>{label}</a>
          ))}
        </nav>
        <span className="spacer" />
        <span className="muted small hide-mobile">{session.user.email}</span>
        <button className="ghost" onClick={() => supabase.auth.signOut()}>退出</button>
      </header>
      <main>
        {section === 'posts' ? <Posts id={id} /> :
         section === 'assets' ? <Assets /> :
         section === 'design' ? <Designer id={id} /> :
         <Products id={id} />}
      </main>
      <UpdateBanner />
      <Toaster />
    </>
  )
}

// 上线新版本后提示“点这里更新”：服务器上的 version.json 和页面自己的版本号不一样就显示。
// 打开、切回 App、每 5 分钟各检查一次（加到主屏幕的 App 不会自己刷新，所以要这个）。
function UpdateBanner() {
  const [next, setNext] = useState(null)
  useEffect(() => {
    const check = async () => {
      try {
        const r = await fetch('./version.json?t=' + Date.now(), { cache: 'no-store' })
        if (!r.ok) return
        const { build } = await r.json()
        if (build && build !== __BUILD_ID__) setNext(build)
      } catch { /* 没网就下次再看 */ }
    }
    check()
    const onShow = () => document.visibilityState === 'visible' && check()
    document.addEventListener('visibilitychange', onShow)
    const t = setInterval(check, 5 * 60 * 1000)
    return () => { document.removeEventListener('visibilitychange', onShow); clearInterval(t) }
  }, [])
  if (!next) return null
  return (
    <button className="update-banner" onClick={() => location.replace(location.pathname + '?v=' + next + location.hash)}>
      有新版本 · 点这里更新
    </button>
  )
}
