import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 部署在 GitHub Pages：https://chenyu987.github.io/sellwanwu/
export default defineConfig({
  plugins: [react()],
  base: './',
})
