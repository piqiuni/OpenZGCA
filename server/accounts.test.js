import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createAccounts } from './accounts.js'
import test from 'node:test'
import { guestHandler, guestHost } from './guest.js'
import { defaults, newItem } from '../src/desk-config.js'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(),'oz-accounts-'))
  let handler = guestHandler(root,root)
  const server = createServer((req,res) => handler(req,res,() => res.writeHead(404).end()))
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(root,{recursive:true,force:true})
  })
  const port = server.address().port
  const local = `127.0.0.1:${port}`
  function call(path, cookie = '', data, origin = `https://${guestHost}`, host = guestHost) {
    const headers = { host,cookie }
    if (data) Object.assign(headers,{ origin,'content-type':'application/json' })
    return new Promise((resolve,reject) => {
      const req = request({hostname:'127.0.0.1',port,path,headers,method:data?'POST':'GET'},async res => {
        const parts = []
        for await (const chunk of res) parts.push(chunk)
        const set = res.headers['set-cookie']?.[0]
        resolve({status:res.statusCode,data:JSON.parse(Buffer.concat(parts)),set,cookie:set?.split(';')[0]})
      })
      req.on('error',reject)
      req.end(data ? JSON.stringify(data) : undefined)
    })
  }
  return { call, local, restart:() => { handler = guestHandler(root,root) },
    file:join(root,'.local','community','accounts.json') }
}

const register = '/api/account/register', login = '/api/account/login', logout = '/api/account/logout'
const credentials = {username:'共建者_A',password:'test-only passphrase'}
const claim = {spaceId:'c8-f4',nickname:'测试作者',name:'靠窗座位',description:'窗边第二排'}

test('only a locally provisioned account can log in as a community reviewer',async t=>{
  const {call,file,restart}=await fixture(t)
  const guest=await call('/api/me')
  const attempts=await call(register,guest.cookie,{...credentials,reviewer:true,role:'admin'})
  assert.equal((await call('/api/me',attempts.cookie)).data.reviewer,false)
  const accounts=createAccounts(dirname(file))
  await assert.rejects(accounts.createReviewer(credentials),{status:409})
  const reviewer={...credentials,username:'测试维护员'}
  await accounts.createReviewer(reviewer)
  restart()
  const session=await call(login,guest.cookie,reviewer)
  const me=(await call('/api/me',session.cookie)).data
  assert.equal(me.reviewer,true)
  assert.equal(me.local,false)
  assert.ok((await call('/api/spaces',session.cookie)).data.desks)
  await call(logout,session.cookie,{})
  assert.equal((await call('/api/me',session.cookie)).data.reviewer,false)
})

test('desk designs follow the account across devices, stay private and reject stale edits', async t=>{
  const {call,restart} = await fixture(t)
  const path = '/api/desk-designs'
  const guest = await call('/api/me')
  const first = await call(register,guest.cookie,credentials)
  const other = await call(register,guest.cookie,{...credentials,username:'用户乙'})
  const design = {kind:'row3',...defaults()}
  design.items.push(newItem('lamp',1,design),newItem('keyboard',0,design))
  const save = {action:'save',name:'窗边工位',login:credentials.username,design}
  assert.equal((await call(path,guest.cookie,save)).status,401)
  assert.equal((await call(path,guest.cookie)).status,401)
  const {data:{saved}} = await call(path,first.cookie,save)
  assert.deepEqual(saved.design,design)
  restart()
  const second = await call(login,guest.cookie,credentials)
  assert.deepEqual((await call(path,second.cookie)).data.designs,[saved])
  assert.deepEqual((await call(path,other.cookie)).data.designs,[])
  const edit = {...save,id:saved.id,revision:saved.revision,name:'更名'}
  assert.equal((await call(path,other.cookie,{...edit,login:'用户乙'})).status,404)
  const updates = await Promise.all([first,second].map(u=>call(path,u.cookie,edit)))
  assert.deepEqual(updates.map(r=>r.status).sort(),[200,409])
  for (const item of [{type:'other'},{z:100},{x:null},{color:'red'},{seat:4}]) {
    assert.equal((await call(path,first.cookie,{...save,design:{...design,items:[{...design.items[0],...item}]}})).status,400)
  }
  assert.equal((await call(path,first.cookie,{...edit,action:'delete'})).status,409)
  assert.equal((await call(path,first.cookie,{...edit,action:'delete',revision:2})).status,200)
  assert.deepEqual((await call(path,second.cookie)).data.designs,[])
})

test('contributor accounts persist across browsers and remain separate from the prior guest and reviewer',async t => {
  const { call, local, restart, file } = await fixture(t)
  const guest = await call('/api/me')
  assert.equal(guest.data.accounts,true)
  assert.equal(guest.data.account,false)
  assert.equal((await call('/api/claims',guest.cookie,claim)).status,201)
  const created = await call(register,guest.cookie,credentials)
  assert.equal(created.status,201)
  assert.deepEqual(created.data,{ok:true})
  assert.match(created.set,/HttpOnly; Secure; SameSite=Lax/)
  const combined = `${guest.cookie}; ${created.cookie}`
  const me = (await call('/api/me',combined)).data
  assert.deepEqual(me,{account:true,accounts:true,guest:false,reviewer:false,local:false,login:credentials.username})
  assert.equal((await call('/api/claims',combined)).data.claims.length,0)
  assert.equal((await call('/api/claims',combined,{...claim,name:'门边座位'})).status,201)
  const store = await readFile(file,'utf8')
  assert.equal(store.includes(credentials.password),false)
  assert.equal(store.includes(created.cookie.split('=')[1]),false)
  restart()
  assert.deepEqual((await call('/api/me',combined)).data,me)
  const second = await call('/api/me')
  const signIn = await call(login,second.cookie,{...credentials,username:'共建者_a'})
  assert.equal(signIn.status,200)
  assert.notEqual(signIn.cookie,created.cookie)
  assert.equal((await call('/api/claims',signIn.cookie)).data.claims[0].name,'门边座位')
  const signedOut = await call(logout,combined,{})
  assert.match(signedOut.set,/Max-Age=0/)
  assert.deepEqual((await call('/api/me',combined)).data,guest.data)
  assert.equal((await call('/api/claims',combined)).data.claims[0].name,claim.name)
  assert.deepEqual((await call('/api/me',signIn.cookie)).data,me)
  assert.deepEqual((await call('/api/community/me',signIn.cookie,undefined,undefined,local)).data,
    {login:'本机用户',local:true,reviewer:true})
})

test('account requests validate origin, guest cookie, fields and concurrent name registration',async t => {
  const { call } = await fixture(t)
  const guest = await call('/api/me')
  assert.equal((await call(register,'',credentials)).status,401)
  assert.equal((await call(register,guest.cookie,credentials,'https://other.test')).status,403)
  assert.equal((await call(register,guest.cookie,{...credentials,password:'short'})).status,400)
  assert.equal((await call(register,guest.cookie,{...credentials,username:'本机用户'})).status,400)
  const duplicate = await Promise.all([call(register,guest.cookie,credentials),
    call(register,guest.cookie,{...credentials,username:'共建者_ａ'})])
  assert.deepEqual(duplicate.map(r => r.status).sort(),[201,409])
  const denied = await call(login,guest.cookie,{...credentials,password:'different test passphrase'})
  assert.equal(denied.status,401)
  assert.equal(denied.cookie,undefined)
  assert.equal((await call('/api/me',guest.cookie)).data.guest,true)
})
