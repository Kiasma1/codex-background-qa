// Loopback only. The coordinator shares the two URLs, never this implementation.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
const ids=[randomUUID(),randomUUID()];
const fixed=process.argv.includes('--fixed');
const server=createServer((req,res)=>{
  const variant=ids.indexOf(req.url.slice(1));
  if(variant<0||req.method!=='GET'){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
  res.end(`<!doctype html><meta charset="utf-8"><title>本地草稿设置</title>
    <label>标题<input id="title"></label><button id="ok">保存</button><button id="back">取消</button>
    <p id="value"></p><script>
    const key=location.pathname,field=document.querySelector('input'),out=document.querySelector('p');
    function show(){field.value=localStorage.getItem(key)??'蓝色';out.textContent='已存 '+field.value;}
    show();
    document.getElementById('ok').onclick=()=>{localStorage.setItem(key,field.value);show()};
    document.getElementById('back').onclick=()=>{const alt=field.value;show();${variant===1&&!fixed?"localStorage.setItem(key,alt);":""}};
    </script>`);
});
server.listen(0,'127.0.0.1',()=>console.log(JSON.stringify(ids.map(id=>'http://127.0.0.1:'+server.address().port+'/'+id))));
setTimeout(()=>server.close(),900000).unref();
process.stdin.once('data',()=>server.close());
