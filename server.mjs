import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes,scryptSync,timingSafeEqual} from 'node:crypto'
import {pathToFileURL} from 'node:url'

function check(ok,message='操作无效',status=400){
  if(!ok) throw Object.assign(new Error(message),{status})
}
function field(value,max=100){
  check(typeof value==='string' && value.trim() && value.length<=max,'内容为空或过长')
  return value.trim()
}
const token=()=>randomBytes(32).toString('hex')
function respond(res,data,status=200){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
  res.end(JSON.stringify(data))
}
export function build(file=':memory:'){
  const db=new DatabaseSync(file)
  db.exec(`
    CREATE TABLE IF NOT EXISTS users(name TEXT PRIMARY KEY,salt TEXT,hash BLOB);
    CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,name TEXT,expires INTEGER);
    CREATE TABLE IF NOT EXISTS items(
      id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT,category TEXT,info TEXT,cents INTEGER,
      seller TEXT,buyer TEXT,status TEXT);
  `)
  const one=(sql,...params)=>db.prepare(sql).get(...params)
  const all=(sql,...params)=>db.prepare(sql).all(...params)
  const run=(sql,...params)=>db.prepare(sql).run(...params)
  
  if(!one('PRAGMA user_version').user_version){
    const samples=[
      ['离散数学教材','书籍','有少量铅笔批注，教学楼北门。',1200],
      ['折叠露营椅','生活','坐垫可拆洗，食堂门口。',2600],
      ['有线机械键盘','数码','红轴，含原装线，图书馆一楼。',8500],
      ['双人羽毛球拍','运动','含三个羽毛球，体育馆东门。',3900],
      ['可调光台灯','生活','三档亮度，宿舍区自取。',1800],
      ['算法导论','书籍','无缺页，图书馆南门交接。',3200]
    ]
    for(const s of samples)run("INSERT INTO items VALUES(NULL,?,?,?,?,'',NULL,'available')",...s)
    db.exec('PRAGMA user_version=1')
  }
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
    try{
      const path=req.url
      if(req.method==='GET' && ['/','/app.js','/style.css'].includes(path)){
        const filename=path==='/'?'index.html':path.slice(1)
        const mime={'index.html':'text/html','style.css':'text/css','app.js':'text/javascript'}
        res.setHeader('Content-Type',mime[filename]+'; charset=utf-8')
        return res.end(readFileSync(new URL(filename,import.meta.url)))
      }
      const sid=req.headers.cookie?.split('; ').find(s=>s.startsWith('campus_loop='))?.slice('campus_loop='.length)||''
      const user=one('SELECT name FROM sessions WHERE id=? AND expires>?',sid,Date.now())?.name||''
      if(req.method==='GET' && path==='/state'){
        return respond(res,{user,items:all('SELECT id,title,category,info,cents,seller,status,CASE WHEN seller=? OR buyer=? THEN buyer END AS buyer FROM items ORDER BY id DESC',user,user)})
      }
      check(req.method==='POST' && path==='/api','路径无效',404)
      check(req.headers['content-type']==='application/json' &&
        (!req.headers.origin||req.headers.origin==='http://'+req.headers.host),'请求来源无效',403)
      const parts=[]
      let length=0
      for await(const chunk of req){
        length+=chunk.length
        check(length<100000,'输入过长',413)
        parts.push(chunk)
      }
      let body
      try{body=JSON.parse(Buffer.concat(parts).toString())}catch{check(false,'无效 JSON')}
      check(body && typeof body==='object')
      const {action,id}=body
      function cookie(value,seconds){
        res.setHeader('Set-Cookie','campus_loop='+value+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+seconds)
      }
      if(action==='login'||action==='register'){
        const name=field(body.name,32)
        const pass=body.password
        check(typeof pass==='string' && pass.length>=8 && pass.length<=128,'密码长度须为 8 到 128 位')
        const record=one('SELECT * FROM users WHERE name=?',name)
        if(action==='register'){
          
          check(!record,'用户名已存在',409)
          const salt=token()
          run('INSERT INTO users VALUES(?,?,?)',name,salt,scryptSync(pass,salt,64))
        }else{
          check(record && timingSafeEqual(record.hash,scryptSync(pass,record.salt,64)),'用户名或密码有误',401)
        }
        const next=token()
        run('DELETE FROM sessions WHERE id=? OR expires<=?',sid,Date.now())
        run('INSERT INTO sessions VALUES(?,?,?)',next,name,Date.now()+86400000)
        cookie(next,86400)
      }else if(action==='logout'){
        run('DELETE FROM sessions WHERE id=?',sid)
        cookie('',0)
      }else{
        check(user,'请先登录',401)
        
        if(action==='publish'){
          const {title,category,info,cents}=body
          check(Number.isSafeInteger(cents)&&cents>=0&&cents<=9999900,'价格无效')
          check(['数码','生活','运动','书籍'].includes(category),'分类无效')
          run("INSERT INTO items VALUES(NULL,?,?,?,?,?,NULL,'available')",field(title,70),category,field(info,400),cents,user)
        }else{
          check(Number.isInteger(id))
          let change
          if(action==='reserve'){
            change=run("UPDATE items SET buyer=?,status='held' WHERE id=? AND seller<>? AND seller<>'' AND status='available'",user,id,user)
          }else if(action==='cancel'){
            change=run("UPDATE items SET buyer=NULL,status='available' WHERE id=? AND (buyer=? OR seller=?) AND status='held'",id,user,user)
          }else if(action==='finish'){
            change=run("UPDATE items SET status='sold' WHERE id=? AND seller=? AND status='held'",id,user)
          }else if(action==='withdraw'){
            change=run("DELETE FROM items WHERE id=? AND seller=? AND status='available'",id,user)
          }else check(false)
          check(change.changes,'状态已变化或无权操作，请刷新后重试',409)
        }

      }
      respond(res,{ok:true})
    }catch(e){
      if(!e.status) console.error(e)
      respond(res,{error:e.status?e.message:'服务暂时不可用'},e.status||500)
    }
  })
  server.on('close',()=>db.close())
  return server
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const port=Number(process.env.PORT||4212)
  const app=build(process.env.DB_PATH||'data.sqlite').listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+app.address().port))
}
