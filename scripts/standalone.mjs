// Offline distribution. Vite emits one script and one style sheet, including the font data.
import { build } from 'vite'
import { writeFile, readFile } from 'node:fs/promises'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
const { output } = await build({
  configFile: false,
  plugins: [react(), tailwind()],
  base: './',
  build: {
    write: false,
    cssCodeSplit: false,
    assetsInlineLimit: Infinity,
    modulePreload: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
})
const scripts = output.filter((x) => x.type === 'chunk')
const styles = output.filter((x) => x.fileName.endsWith('.css'))
if (scripts.length !== 1 || styles.length !== 1) throw Error('Не удалось собрать все ресурсы в один файл')
const icon = 'data:image/svg+xml;base64,' + (await readFile('public/logo.svg')).toString('base64')
const code = scripts[0].code.replaceAll('./logo.svg', icon).replace(/<\/script/gi, '<\\/script')
const html = output
  .find((x) => x.fileName === 'index.html')
  .source.replaceAll('./logo.svg', icon)
  .replace(/<script[^>]+src="[^"]+"[^>]*><\/script>/, () => '<script type="module">' + code + '</script>')
  .replace(/<link rel="stylesheet"[^>]+>/, () => '<style>' + styles[0].source + '</style>')
await writeFile('DayByDone.html', html)
console.log('Готово · DayByDone.html')
