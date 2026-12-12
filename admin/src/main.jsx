import React from 'react'
import { createRoot } from 'react-dom/client'
import App, { UpdateBanner } from './App'
import './styles.css'

// 更新提示放在最外层：登录页、加载中也能看到
createRoot(document.getElementById('root')).render(<><App /><UpdateBanner /></>)
