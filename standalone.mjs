import { readFileSync, writeFileSync } from 'node:fs'
const load = (p) => readFileSync('dist/' + p, 'utf8')
const html = load('index.html')
  .replace(
    /<script[^>]+src="([^"]+)"[^>]*><\/script>/,
    (_, p) =>
      '<script type="module">' +
      load(p).replaceAll('</script>', '<\\/script>') +
      '</script>',
  )
  .replace(
    /<link [^>]*stylesheet[^>]*href="([^"]+)"[^>]*>/,
    (_, p) => '<style>' + load(p) + '</style>',
  )
if (!html.includes('data:application/octet-stream;base64') || html.includes('src="./assets/') || !html.includes('<style>')) {
  throw new Error('Standalone build still depends on external assets')
}
const notices = readFileSync('Third-party-notices.txt', 'utf8').replaceAll('--', '—')
writeFileSync('dist/Texel.html', html + '\n<!--\n' + notices + '\n-->')
