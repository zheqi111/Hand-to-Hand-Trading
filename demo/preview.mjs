import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const html=await readFile(new URL('./index.html',import.meta.url));
const port=Number(process.env.PORT || 5173);
createServer((req,res)=>{
  if (!['/','/index.html'].includes(req.url.split('?')[0])) {res.writeHead(404);res.end();return;}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);
}).listen(port,'0.0.0.0',()=>console.log('Hand to Hand demo at http://localhost:'+port));
