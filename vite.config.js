import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { TDesignResolver } from '@tdesign-vue-next/auto-import-resolver'

const CLARITY_PROJECT_ID_PATTERN = /^[a-z0-9]{6,32}$/

export function createClarityPlugin(projectId = process.env.VITE_CLARITY_PROJECT_ID) {
  const id = typeof projectId === 'string' ? projectId.trim() : ''
  if (!id || id === 'yourProjectId') return null
  if (!CLARITY_PROJECT_ID_PATTERN.test(id)) {
    throw new Error(`无效的 VITE_CLARITY_PROJECT_ID：${id}，应为 6-32 位小写字母或数字`)
  }

  const snippet = `
    <script>
      (function(c,l,a,r,i,t,y){
        c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
        t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
        y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
      })(window, document, "clarity", "script", ${JSON.stringify(id)});
    </script>`

  return {
    name: 'clarity-analytics',
    apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html.includes('<head>')
          ? html.replace('<head>', `<head>${snippet}`)
          : `${snippet}${html}`
      }
    }
  }
}

function gitHash() {
  try {
    return execSync('git rev-parse --short HEAD', {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      stdio: ['ignore', 'pipe', 'ignore']
    }).toString().trim()
  } catch {
    return 'unknown'
  }
}

function manualChunks(id) {
  if (!id.includes('node_modules')) return
  const path = id.replace(/\\/g, '/')
  if (path.includes('/tdesign-icons-vue-next/')) return 'vendor-tdesign-icons'
  if (path.includes('/tdesign-vue-next/')) return 'vendor-tdesign'
  if (path.includes('/vue-i18n/')) return 'vendor-i18n'
  if (path.includes('/vue-router/')) return 'vendor-router'
  if (path.includes('/pinia/')) return 'vendor-pinia'
  if (path.includes('/@vue/') || path.includes('/vue/')) return 'vendor-vue'
  return 'vendor'
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const clarity = createClarityPlugin(env.VITE_CLARITY_PROJECT_ID)

  return {
    plugins: [
      vue(),
      AutoImport({
        resolvers: [TDesignResolver({ library: 'vue-next', resolveIcons: true })],
        dts: false
      }),
      Components({
        resolvers: [TDesignResolver({ library: 'vue-next', resolveIcons: true })],
        dts: false
      }),
      ...(clarity ? [clarity] : [])
    ],
    define: { __APP_VERSION__: JSON.stringify(gitHash()) },
    cacheDir: 'node_modules/.vite',
    build: {
      outDir: 'dist',
      rollupOptions: {
        output: { manualChunks }
      }
    }
  }
})
