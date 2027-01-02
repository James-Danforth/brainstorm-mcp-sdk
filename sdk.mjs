// One command for scaffolding and a repeatable offline protocol smoke test.
import {execFileSync} from 'node:child_process'
import {mkdirSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const start=performance.now()
const [mode,target]=process.argv.slice(2)
if(!['init','test','sync','check-sync'].includes(mode)||!target){
  console.error('node sdk.mjs init <new-directory> | test <server.exe> | sync|check-sync <brainstorm-directory>')
  process.exit(2)
}
const run=(exe,args,input='',cwd=process.cwd())=>execFileSync(exe,args,
  {cwd,input,encoding:'utf8',timeout:60000,windowsHide:true}).trim()
let exe=resolve(target)
const read=file=>readFileSync(fileURLToPath(new URL(file,import.meta.url)),'utf8')
if(mode==='sync'||mode==='check-sync'){
  const root=fileURLToPath(new URL('.',import.meta.url))
  const dir=join(root,'.brainstorm','sync')
  mkdirSync(dir,{recursive:true})
  run('brainstorm',['apply','--strict'],['=== file brainstorm.toml ===','[package]',
    'name = "sync"','entry = "boundaries/main.bs"','[capabilities]','cli = true',
    '[capabilities.fs]','read = ["**"]','write = ["mcp_sdk/**","web_mcp/core/**"]',
    '=== file boundaries/main.bs ===',read('examples/sync.bs.in')].join('\n'),dir)
  run('brainstorm',['build'],'',dir)
  execFileSync(join(dir,'dist',process.platform==='win32'?'sync.exe':'sync'),[exe,mode],
    {cwd:root,stdio:'inherit',windowsHide:true})
  process.exit(0)
}
if(mode==='init'){
  const files=['core/jsonrpc.bs','core/schema.bs','core/router.bs','boundary/stdio.bs']
  const batch=['=== file brainstorm.toml ===','[package]','name = "server"',
    'entry = "boundaries/main.bs"','[capabilities]','cli = true','ffi = true',
    ...files.flatMap(f=>['=== file mcp_sdk/'+f+' ===',read('mcp_sdk/'+f)]),
    '=== file boundaries/main.bs ===',read('examples/ping.bs.in')].join('\n')
  mkdirSync(exe) // Exclusive creation prevents overwriting a user's project.
  run('brainstorm',['apply','--strict'],batch,exe)
  run('brainstorm',['build'],'',exe)
  exe=join(exe,'dist','server.exe')
}
const ready=performance.now()
const meta={'io.modelcontextprotocol/protocolVersion':'2026-07-28'}
const frames=[]
function add(method,params){
  frames.push({jsonrpc:'2.0',id:frames.length+1,method,params})
}
add('initialize',{protocolVersion:'2025-11-25',clientInfo:{name:'smoke',version:'1'},capabilities:{}})
frames.push({jsonrpc:'2.0',method:'notifications/initialized'})
add('tools/list',{})
add('server/discover',{_meta:meta})
add('tools/list',{_meta:meta})
add('ping',{})
if(mode==='init'){
  add('tools/call',{name:'ping',arguments:{}})
  add('tools/call',{name:'ping',arguments:{},_meta:meta})
  add('tools/call',{name:'ping',arguments:{extra:true}})
}
const output=run(exe,[],frames.map(f=>JSON.stringify(f)).join('\n')+'\n')
const rows=output.split(/\r?\n/).map(s=>JSON.parse(s))
assert.deepEqual(rows.map(r=>r.id),frames.filter(f=>f.id).map(f=>f.id))
const [init,legacy,discover,modern,ping,one,two,bad]=rows
assert.equal(init.result.protocolVersion,'2025-11-25')
assert(discover.result.supportedVersions.includes('2026-07-28'))
assert.equal(modern.result.resultType,'complete')
assert.deepEqual(legacy.result.tools,modern.result.tools)
assert.deepEqual(ping.result,{})
if(mode==='init'){
  for(const r of [one,two]) assert.equal(r.result.content[0].text,'pong')
  assert.equal(two.result.resultType,'complete')
  assert.equal(bad.error.code,-32602)
}
console.log(JSON.stringify({ok:true,exe,tools:legacy.result.tools.map(t=>t.name),
  setupMs:Math.round(ready-start),smokeMs:Math.round(performance.now()-ready)}))
