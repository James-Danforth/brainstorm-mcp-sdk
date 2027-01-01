import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const read = file => readFileSync(file, 'utf8')
const run = (exe, args, input = '', env = process.env) =>
  execFileSync(exe, args, {input, env, encoding:'utf8', timeout:60000, windowsHide:true}).trim()
const sdk = ['mcp_sdk/core/jsonrpc.bs','mcp_sdk/core/router.bs','mcp_sdk/core/schema.bs','mcp_sdk/boundary/stdio.bs']
function build(name, files, entry, caps) {
  const dir = resolve('.brainstorm','standalone',name)
  mkdirSync(dir,{recursive:true})
  const batch = ['=== file brainstorm.toml ===','[package]','name = "'+name+'"',
    'entry = "boundaries/main.bs"','[capabilities]','cli = true',caps,
    ...files.flatMap(file=>['=== file '+file+' ===',read(file)]),
    '=== file boundaries/main.bs ===',entry].join('\n')
  run('brainstorm',['--project',dir,'apply','--strict'],batch)
  run('brainstorm',['--project',dir,'build'])
  return join(dir,'dist',name+'.exe')
}
const ping = build('ping',sdk,read('examples/ping.bs.in'),'ffi = true')
const bench = build('bench',[sdk[0],'web_mcp/core/html_clean.bs','web_mcp/core/md_convert.bs','web_mcp/core/slicer.bs'],
  read('examples/benchmark.bs.in'),'[capabilities.fs]\nread = ["**"]')
const web = resolve(process.env.WEB_MCP_TEST_BINARY || 'dist/web-mcp.exe')
const meta = {'io.modelcontextprotocol/protocolVersion':'2026-07-28'}
const req = (id,method,params={})=>({jsonrpc:'2.0',id,method,params})
const call = (id,name,arguments_,modern=false)=>req(id,'tools/call',{name,arguments:arguments_,...(modern?{_meta:meta}:{})})
function rpc(exe,frames,env) {
  const lines = frames.map(x=>typeof x === 'string'?x:JSON.stringify(x)).join('\n')
  return run(exe,[],lines+'\n',env).split(/\r?\n/).map(line=>JSON.parse(line))
}
for (const exe of [ping,web]) {
  const [init,discover,legacy,modern,bad,unknown,invalid] = rpc(exe,[
    req(1,'initialize'),req(undefined,'notifications/initialized'),req(2,'server/discover'),
    req(3,'tools/list'),req('a','tools/list',{_meta:meta}),'bad',req(4,'missing'),call(5,'unknown',{})])
  assert.equal(init.result.protocolVersion,'2025-11-25')
  assert.deepEqual(discover.result.supportedVersions,['2026-07-28','2025-11-25'])
  assert.deepEqual(Object.keys(legacy.result),['tools'])
  assert.deepEqual(legacy.result.tools.map(t=>t.name),exe===ping?['ping']:['search','fetch','find_in_page'])
  assert.equal(modern.id,'a')
  assert.equal(modern.result.resultType,'complete')
  assert.equal(modern.result.cacheScope,'public')
  assert.deepEqual([bad,unknown,invalid].map(r=>r.error.code),[-32700,-32601,-32602])
}
for(const r of rpc(ping,[call(1,'ping',{}),call(2,'ping',{},true)])) {
  assert.equal(r.result.content[0].text,'pong')
  assert.equal(r.result.resultType,r.id===2?'complete':undefined)
}
const home = resolve('.brainstorm','test-home')
const cache = join(home,'.cache','web-mcp')
mkdirSync(cache,{recursive:true})
const env = {...process.env,USERPROFILE:home,SEARXNG_URL:''}
const url = 'https://example.com/'
const tokenCount = s=>Math.ceil([...s].length/4)
for (const file of readdirSync('fixtures')) {
  const path = resolve('fixtures',file)
  const page = JSON.parse(run(bench,[path]))
  assert.equal(page.toc.length,2)
  assert(!page.md.includes('junk'))
  const digest = createHash('sha256').update(url).digest('hex')
  writeFileSync(join(cache,digest+'.json'),JSON.stringify({...page,url,toc:JSON.stringify(page.toc),stamp:Math.floor(Date.now()/1000)}))
  const [opening,section,found] = rpc(web,[
    call(1,'fetch',{url:url+'?utm_source=x#demo'}),
    call(2,'fetch',{url,section_id:'s2',max_tokens:100},true),
    call(3,'find_in_page',{url,query:page.toc[1].heading,max_matches:1})
  ],env).map(r=>JSON.parse(r.result.content[0].text))
  assert(opening.cached && opening.truncated)
  assert.equal(tokenCount(opening.content),500)
  assert(section.content.startsWith('## '+page.toc[1].heading))
  assert(tokenCount(section.content)<=100)
  assert.equal(found.matches[0].section_id,'s2')
  console.log(file,tokenCount(read(path)),tokenCount(opening.content),tokenCount(JSON.stringify(opening)))
}
for(const r of rpc(web,[call(1,'fetch',{url,max_tokens:99}),call(2,'search',{query:'q',extra:1}),
  call(3,'fetch',{url:'file:///a'}),call(4,'find_in_page',{url,query:'q',max_matches:6})],env)) {
  assert.equal(r.error.code,-32602)
}
// Exercise migration, ranking, expiry and persistence without a network provider.
const isolated = mkdtempSync(resolve('.brainstorm','search-test-'))
const searchEnv = {...env,USERPROFILE:isolated}
const store = join(isolated,'.cache','web-mcp')
mkdirSync(store,{recursive:true})
const storePage = (url,title,md,age=0) => {
  const key = createHash('sha256').update(url).digest('hex')
  writeFileSync(join(store,key+'.json'),JSON.stringify({url,title,md,toc:'[]',stamp:Math.floor(Date.now()/1000)-age}))
}
const search = (query,limit=5) => {
  const [r] = rpc(web,[call(1,'search',{query,limit},true)],searchEnv)
  assert.equal(r.result.resultType,'complete')
  return JSON.parse(r.result.content[0].text).results
}
storePage('https://example.org/a','Lunar lander','A lunar lander uses sensors during its descent.')
storePage('https://example.org/b','Space','A lunar orbit.')
storePage('https://example.org/c','Lunar lander','Expired lunar lander.',86401)
assert.deepEqual(search('LUNAR lander',1).map(x=>x.url),['https://example.org/a'])
assert.equal(search('lunar').length,2)
assert.deepEqual(search('zzzznonexistent'),[])
const fresh = 'https://example.org/fresh'
storePage(fresh,'Planetarium','The planetarium opens on Saturday.')
rpc(web,[call(2,'fetch',{url:fresh})],searchEnv)
assert.equal(search('planetarium')[0].url,fresh)
const largeUrl='https://example.org/long'
const largeMd='## Fieldwork\n\n'+'Mineralogy and fieldwork. '.repeat(6500)+'\n\n## Results\n\nUniquequartz discovery.'
storePage(largeUrl,'Fieldwork',largeMd)
const key=createHash('sha256').update(largeUrl).digest('hex')
const archive=join(store,key+'.bsc')
assert.equal(run(web,['compact'],'',searchEnv),'1')
assert.equal(readFileSync(archive).subarray(0,4).toString(),'BSC5')
assert(!readdirSync(store).includes(key+'.json'))
const [sectionHit]=rpc(web,[call(1,'fetch',{url:largeUrl,section_id:'s2'})],searchEnv)
const restored=JSON.parse(sectionHit.result.content[0].text)
assert(restored.cached && restored.content.includes('Uniquequartz'))
assert.equal(search('uniquequartz')[0].url,largeUrl)
const damaged=readFileSync(archive)
damaged[64]^=1
writeFileSync(archive,damaged)
assert.deepEqual(search('uniquequartz'),[])
// A cached XML map supplies the only relevant same-host link.
const host = 'docs.python.org'
const prefix = createHash('sha256').update(host).digest('hex')
storePage('https://docs.python.org/3/py-modindex.html','Modules','Index of Python modules')
storePage('https://docs.python.org/3/testwidget.html','Python testwidget','An example testwidget.')
writeFileSync(join(store,prefix+'.xml'),'<urlset><url><loc>https://docs.python.org/3/testwidget.html</loc></url></urlset>')
writeFileSync(join(store,prefix+'.maptime'),String(Math.floor(Date.now()/1000)))
assert.equal(search('python testwidget')[0].url,'https://docs.python.org/3/testwidget.html')
if(process.argv.includes('--live')) {
  searchEnv.USERPROFILE = mkdtempSync(resolve('.brainstorm','live-test-'))
  const hit = search('python asyncio',1)[0]
  assert.equal(hit.url,'https://docs.python.org/3/library/asyncio.html')
  assert.deepEqual(search('python asyncio',1)[0],hit)
  const [page] = rpc(web,[call(1,'fetch',{url:hit.url,max_tokens:100})],searchEnv)
  const loaded = JSON.parse(page.result.content[0].text)
  assert.equal(loaded.cached,false)
  assert(loaded.content && loaded.toc.length)
  assert.equal(search('python asyncio',1)[0].url,hit.url)
  const next = search('python pathlib',1)[0]
  assert.equal(next.url,'https://docs.python.org/3/library/pathlib.html')
  const denied = rpc(web,[call(1,'fetch',{url:'https://127.0.0.1/'})],env)[0]
  assert.equal(JSON.parse(denied.result.content[0].text).status,-1)
  const live = 'https://www.iana.org/help/example-domains'
  const [first,second] = rpc(web,[call(1,'fetch',{url:live}),call(2,'find_in_page',{url:live,query:'domains'})],env)
  assert(JSON.parse(first.result.content[0].text).toc.length)
  assert(JSON.parse(second.result.content[0].text).matches.length)
}
console.log('PASS')
