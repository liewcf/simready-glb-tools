// Bundle the production player for offline file:// use, without a local server.
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'

const read = name => readFileSync('dist/' + name)
const embedded = {}
const models = JSON.parse(readFileSync('assets.json'))
for (const name of Object.keys(models)) embedded['./models/' + name + '.glb'] = 'model/gltf-binary'
embedded['./basis/basis_transcoder.js'] = 'text/javascript'
embedded['./basis/basis_transcoder.wasm'] = 'application/wasm'
embedded['./credits.md'] = 'text/markdown'
for (const [path,mime] of Object.entries(embedded)) {
  embedded[path] = 'data:' + mime + ';base64,' + read(path).toString('base64')
}
let html = read('index.html').toString()
html = html.replace(/<link rel="stylesheet"[^>]* href="([^"]+)">/, (_,file) => '<style>'+read(file)+'</style>')
html = html.replace(/<script type="module"[^>]* src="([^"]+)"><\/script>/, (_,file) => {
  const js = read(file).toString().replaceAll('</script', '<\\/script')
  return '<script>window.embedded=' + JSON.stringify(embedded) + '</script><script type="module">' + js + '</script>'
})
mkdirSync('../output',{recursive:true})
writeFileSync('../output/First-Light.html', html)
copyFileSync('dist/credits.md','../output/First-Light-credits.md')
