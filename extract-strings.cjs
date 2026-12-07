// 临时脚本：提取 src 下 JS 模块中的中文字符串，生成 labels.js 翻译清单
const fs = require('fs')
const path = require('path')

const roots = ['src/core', 'src/stores', 'src/services']
const out = new Set()

function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    const st = fs.statSync(p)
    if (st.isDirectory()) walk(p)
    else if (/\.js$/.test(name)) {
      const src = fs.readFileSync(p, 'utf8')
      // 匹配单引号或反引号字符串（跳过注释行）
      const lines = src.split('\n')
      lines.forEach((line) => {
        const trimmed = line.trim()
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return
        const re = /'([^'\n]*[\u4e00-\u9fff][^'\n]*)'|`([^`\n]*[\u4e00-\u9fff][^`\n]*)`/g
        let m
        while ((m = re.exec(line))) out.add(m[1] !== undefined ? m[1] : m[2])
      })
    }
  }
}

roots.forEach(walk)
const arr = [...out].sort((a, b) => a.localeCompare(b, 'zh'))
fs.writeFileSync('chinese-strings.json', JSON.stringify(arr, null, 2))
console.log('count:', arr.length)
