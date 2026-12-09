import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 部署在 Cloudflare：https://sellwanwu.lucas-yu-chen.workers.dev（见 wrangler.jsonc）
// 每次构建一个版本号：写进页面，也写成 version.json；页面发现服务器上的版本号变了就提示“点这里更新”
const BUILD_ID = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)

export default defineConfig({
  plugins: [react(), {
    name: 'version-json',
    apply: 'build',
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID }) }) },
  }],
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  base: './',
})
