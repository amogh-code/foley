// Bundle into one self-contained file: dist/foley.html
const fs = require('fs'), path = require('path');
let html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
html = html.replace('<link rel="stylesheet" href="style.css">', () => '<style>\n' + fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8') + '</style>');
html = html.replace(/<script src="(js\/[\w.]+)"><\/script>/g, (_, f) => '<script>\n' + fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/<\/script/g, '<\\/script') + '\n</script>');
// Air DJ: embed MediaPipe (Apache-2.0) as inert text blocks; airdj.js turns them into blob scripts on demand.
const esc = (t) => t.replace(/<\/script/gi, '<\\/script');
const vend = (f) => fs.readFileSync(path.join(__dirname, 'vendor/mediapipe', f), 'utf8');
html = html.replace('</body>', () => '<script type="text/plain" id="mp-vision">' + esc(vend('vision_bundle.js')) + '</script>\n<script type="text/plain" id="mp-assets">' + esc(vend('mp-assets.js')) + '</script>\n</body>');
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist/foley.html'), html);
// GitHub Pages serves docs/
fs.mkdirSync(path.join(__dirname, 'docs'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'docs/index.html'), html);
console.log('dist/foley.html', (html.length / 1024).toFixed(1) + ' KB');
