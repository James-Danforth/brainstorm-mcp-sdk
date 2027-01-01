// Measure process startup separately from request/response time. No network.
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const binary=resolve(process.argv[2] || 'dist/web-mcp.exe')
const home=mkdtempSync(join(tmpdir(),'mcp-bench-'))
const env={...process.env,USERPROFILE:home,SEARXNG_URL:''}
const samples={},payloads={}
function record(metric,start){
  ;(samples[metric]??=[]).push(performance.now()-start)
}
try{
  for(let trial=0;trial<20;trial++){
    const modern=trial%2===0
    const version=modern?'2026-07-28':'2025-11-25'
    const meta=modern?{_meta:{'io.modelcontextprotocol/protocolVersion':version}}:{}
    const start=performance.now()
    const child=spawn(binary,[],{env,windowsHide:true,timeout:10000})
    const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
    let id=0
    async function send(method,args={}){
      const req={jsonrpc:'2.0',method,id:++id,params:{...meta,...args}}
      child.stdin.write(JSON.stringify(req)+'\n')
      const {value}=await lines.next()
      const res=JSON.parse(value)
      assert.equal(res.id,id)
      assert(res.result&&!res.result.isError)
      return res.result
    }
    try{
      if(modern) await send('server/discover')
      else {
        await send('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'bench',version:'1'}})
        child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
      }
      record(version+' handshake',start)
      const {tools}=await send('tools/list')
      record(version+' ready',start)
      payloads.tools=JSON.stringify(tools)
      const ping=tools[0].name==='ping'
      const args=ping?{name:'ping',arguments:{}}:{name:'search',arguments:{query:'python asyncio',limit:1}}
      const first=performance.now()
      const result=await send('tools/call',args)
      record('first call',first)
      payloads.result=result.content[0].text
      if(ping) assert.equal(payloads.result,'pong')
      else assert.equal(JSON.parse(payloads.result).results[0].url,'https://docs.python.org/3/library/asyncio.html')
      for(let i=0;i<10;i++){
        const t=performance.now()
        await send('tools/call',args)
        record('repeat call',t)
      }
    }finally{child.stdin.end()}
  }
  for(const [metric,values] of Object.entries(samples)){
    values.sort((a,b)=>a-b)
    const mid=values.length/2
    console.log(metric,'ms median',((values[mid-1]+values[mid])/2).toFixed(2),'p95',values[Math.ceil(values.length*.95)-1].toFixed(2))
  }
  console.log('UTF8 bytes',Object.fromEntries(Object.entries(payloads).map(([k,s])=>[k,Buffer.byteLength(s)])))
  if(process.argv.includes('--tokens')){
    const code='import sys,json,tiktoken; enc=tiktoken.get_encoding("o200k_base"); print({k:len(enc.encode_ordinary(v)) for k,v in json.load(sys.stdin).items()})'
    console.log('o200k_base',execFileSync('python',['-c',code],{input:JSON.stringify(payloads),encoding:'utf8',windowsHide:true}).trim())
  }
}finally{rmSync(home,{recursive:true,force:true})}
