import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';

const source = name=>readFile(new URL('../public/'+name,import.meta.url),'utf8');
const [page,css,engine,sample,study,activity,lab] = await Promise.all(
  ['paper-lab.html','paper-lab.css','paper-engine.js','paper-sample.js','opening-study.js','agent-activity.js','paper-lab.js'].map(source)
);
const inline = [engine,sample,study,activity,lab].map(code=>code
  .replace(/^import \{[^\n]+\} from '\.\/(?:paper-engine|paper-sample|opening-study|agent-activity)\.js';\r?\n/gm,'')
  .replace(/^export /gm,'')).join('\n');
if (/^import /m.test(inline)) throw new Error('The offline replay has a new external dependency.');
const html = page
  .replace('<link rel="stylesheet" href="/outlook.css">','')
  .replace('<!-- trading horizons -->','')
  .replace('<link rel="stylesheet" href="/paper-lab.css">',()=>'<style>'+css+'</style>')
  .replace('<script type="module" src="/paper-lab.js"></script>',()=>'<script type="module">\n'+inline+'\n</script>')
  .replace('Research workspace</span>','Offline replay</span>')
  .replaceAll('href="/"','href="https://github.com/zheqi111/Hand-to-Hand-Trading"')
  .replace('class="workspace" href="/admin">Administrator','class="workspace" href="http://127.0.0.1:5173/agent-lab">Open full local app')
  .replaceAll('href="/admin"','href="http://127.0.0.1:5173/admin"')
  .replace('<div class="modes"','<div hidden class="modes"');
const target=resolve(process.argv[2] || 'Agent-Lab.html');
await writeFile(target,html);
console.log('Offline replay saved to '+target);
