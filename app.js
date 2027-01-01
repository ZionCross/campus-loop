const $=id=>document.getElementById(id)
const show=(id,visible)=>$(id).hidden=!visible
function el(tag,text,cls){
  const node=document.createElement(tag)
  if(text!==undefined)node.textContent=text
  if(cls)node.className=cls
  return node
}
function button(label,handler){
  const btn=el('button',label)
  btn.type='button'
  btn.onclick=handler
  return btn
}
let state
async function sync(){
  state=await (await fetch('/state')).json()
  $('who').textContent=state.user||'访客'
  show('logout',!!state.user)
  show('access',!state.user)
  show('compose',!!state.user)
  refresh()
}
async function send(action,values={}){
  $('notice').textContent=''
  try{
    const res=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...values})})
    const result=await res.json()
    if(!res.ok) throw Error(result.error)
    await sync()
    return true
  }catch(e){$('notice').textContent=e.message;return false}
}
$('auth').onsubmit=async e=>{
  e.preventDefault()
  if(await send(e.submitter.value,{name:$('name').value,password:$('password').value})){
    $('auth').reset()
    $('access').open=false
  }
}
$('logout').onclick=async()=>{if(await send('logout'))reset()}
$('search').oninput=refresh

function reset(){
  $('editor').reset()
  $('compose').open=false
  for(const key of ['scope','kind'])$(key).selectedIndex=0
  $('search').value=''
  refresh()
}
$('editor').onsubmit=async e=>{
  e.preventDefault()
  const cents=Math.round(Number($('price').value)*100)
  if(await send('publish',{title:$('title').value,category:$('category').value,info:$('info').value,cents}))reset()
}
$('scope').onchange=$('kind').onchange=refresh
function refresh(){
  const list=$('list')
  list.replaceChildren()
  const user=state.user
  const scope=$('scope').selectedIndex
  const q=$('search').value.trim().toLowerCase()
  for(const item of state.items){
    const {id,title,category,info,cents,seller,status,buyer}=item
    if($('kind').selectedIndex && $('kind').value!==category)continue
    if(![title,info].join(' ').toLowerCase().includes(q))continue
    if(scope===1 && (status!=='available'||!seller||seller===user))continue
    if(scope===2 && (!user||seller!==user))continue
    if(scope===3 && (!user||buyer!==user||status!=='held'))continue
    const card=el('article')
    const mark={available:'在售',held:'已预约',sold:'已成交'}
    const actions=el('div',undefined,'row')
    function act(label,action){
      actions.append(button(label,()=>send(action,{id})))
    }
    if(seller && user){
      if(status==='available' && seller!==user)act('预约','reserve')
      if(status==='available' && seller===user)act('下架','withdraw')
      if(status==='held' && [seller,buyer].includes(user))act('取消预约','cancel')
      if(status==='held' && seller===user)act('确认成交','finish')
    }
    const banner=el('div',undefined,'row')
    banner.append(el('small',category+'　 /　'+(seller?mark[status]:'示例')),el('strong','¥'+(cents/100).toFixed(2)))
    card.append(banner,el('h2',title),el('p',info))
    if(seller)card.append(el('p','发布人 '+seller+(buyer?' · 预约人 '+buyer:'')))
    card.append(actions)
    list.append(card)
  }
  if(!list.children.length)list.append(el('p','没有符合条件的物品。'))
}

sync()
