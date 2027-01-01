import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from './server.mjs'

async function setup(t){
  const server=build()
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>new Promise(done=>server.close(done)))
  const url='http://127.0.0.1:'+server.address().port
  function client(){
    let cookie=''
    return async(action,args={},status=200)=>{
      const res=await fetch(url+(action?'/api':'/state'),action?{
        method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({action,...args})
      }:{headers:{cookie}})
      if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
      const result=await res.json()
      assert.equal(res.status,status,JSON.stringify(result))
      return result
    }
  }
  return [client(),client()]
}
const account={name:'tester',password:'demo-pass-01'}
test('register, logout and reauthenticate',async t=>{
  const [a]=await setup(t)
  await a('register',account)
  assert.equal((await a()).user,'tester')
  await a('logout')
  assert.equal((await a()).user,'')
  await a('login',{...account,password:'wrong-password'},401)
  await a('login',account)
  assert.equal((await a()).user,'tester')
})

const item={title:'键盘',category:'数码',info:'图书馆',cents:3200}
test('price and ownership validation',async t=>{
  const [seller,buyer]=await setup(t)
  await seller('register',account)
  await buyer('publish',item,401)
  await seller('publish',{...item,cents:-1},400)
  await seller('publish',item)
  const {id}=(await seller()).items[0]
  await seller('reserve',{id},409)
  await seller('withdraw',{id})
  assert.ok(!(await seller()).items.some(p=>p.id===id))
})
test('two buyers race for one listing, only seller can close',async t=>{
  const [a,b]=await setup(t)
  await a('register',account)
  await a('publish',item)
  const {id}=(await a()).items[0]
  await b('register',{...account,name:'B'})
  await a('register',{...account,name:'C'})
  const attempts=await Promise.allSettled([a('reserve',{id}),b('reserve',{id})])
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1)
  const [winner,other]=attempts[0].status==='fulfilled'?[a,b]:[b,a]
  assert.equal((await other()).items[0].buyer,null)
  await other('reserve',{id},409)
  await winner('finish',{id},409)
  await winner('cancel',{id})
  await other('reserve',{id})
  await winner('login',account)
  await winner('finish',{id})
  assert.equal((await other()).items[0].status,'sold')
  await other('cancel',{id},409)
})
