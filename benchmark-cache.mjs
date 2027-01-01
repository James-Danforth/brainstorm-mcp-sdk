// Benchmarks operate on an isolated copy, never compact the user's cache.
import {execFileSync,spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,readdirSync,rmSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import * as z from 'node:zlib'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const exe=resolve(process.env.WEB_MCP_TEST_BINARY||'dist/web-mcp.exe')
const run=(cmd,args,env=process.env,input='')=>execFileSync(cmd,args,{env,input,encoding:'utf8',windowsHide:true,timeout:90000}).trim()
const source=resolve(process.env.USERPROFILE,'.cache/web-mcp')
const home=mkdtempSync(join(tmpdir(),'reader-bench-'))
const env={...process.env,USERPROFILE:home,SEARXNG_URL:''}
const dir=join(home,'.cache/web-mcp')
mkdirSync(dir,{recursive:true})
const median=a=>a.sort((x,y)=>x-y)[Math.floor(a.length/2)]
const sum=a=>a.reduce((s,b)=>s+b.length,0)
const samples=[]
const read=f=>readFileSync(f,'utf8')
async function latency(binary,queries=['http']) {
  const proc=spawn(binary,['serve'],{env,windowsHide:true})
  const lines=createInterface({input:proc.stdout})[Symbol.asyncIterator]()
  const elapsed=[]
  try {
    for(let i=0;i<(queries.length===1?12:queries.length);i++){
      const msg=JSON.stringify({jsonrpc:'2.0',id:i,method:'tools/call',params:{name:'search',arguments:{query:queries[i%queries.length],limit:3}}})
      const start=performance.now()
      proc.stdin.write(msg+'\n')
      const response=JSON.parse((await lines.next()).value)
      elapsed.push(performance.now()-start)
      assert(JSON.parse(response.result.content[0].text).results.length)
    }
  } finally {proc.stdin.end()}
  return [elapsed[0],median(elapsed.slice(1))].map(x=>+x.toFixed(2))
}
try {
  for(const name of readdirSync(source).filter(f=>/^[a-f0-9]{64}\.(bsc|json)$/.test(f))){
    const id=name.split('.')[0]
    if(name.endsWith('.bsc') && readdirSync(source).includes(id+'.json')) continue
    let data
    if(name.endsWith('.bsc')){
      writeFileSync(join(dir,name),readFileSync(join(source,name)))
      run(exe,['--catalog-export',id],env)
      data=readFileSync(join(dir,id+'.export'))
      rmSync(join(dir,id+'.export'))
      rmSync(join(dir,name))
    } else data=readFileSync(join(source,name))
    samples.push(data)
    writeFileSync(join(dir,id+'.json'),data)
  }
  assert(samples.length)
  console.log('pages',samples.length,'raw',sum(samples),'bytes, encode ms, decode ms')
  const project=resolve('.brainstorm/standalone/codec')
  mkdirSync(project,{recursive:true})
  const batch=['=== file brainstorm.toml ===','[package]','name = "codec"','entry = "boundaries/main.bs"','[capabilities]','cli = true','clock = true','[capabilities.fs]','read = ["**"]']
  for(const file of ['bsc_pack','bsc_entropy','archive']){
    const path='web_mcp/core/'+file+'.bs'
    batch.push('=== file '+path+' ===',read(path))
  }
  batch.push('=== file boundaries/main.bs ===',read('examples/codec-bench.bs.in'))
  run('brainstorm',['--project',project,'apply','--strict'],process.env,batch.join('\n'))
  run('brainstorm',['--project',project,'build','--release'])
  const times=run(join(project,'dist/codec.exe'),[dir]).split(/\r?\n/).slice(1).map(row=>row.split(' ').map(Number))
  console.log('BSC5',times[0][0],median(times.map(t=>t[1])),median(times.map(t=>t[2])))
  for(const [name,pack,unpack] of [
    ['gzip6',x=>z.gzipSync(x,{level:6}),z.gunzipSync],
    ['brotli4',x=>z.brotliCompressSync(x,{params:{[z.constants.BROTLI_PARAM_QUALITY]:4}}),z.brotliDecompressSync],
    ['zstd3',x=>z.zstdCompressSync(x,{params:{[z.constants.ZSTD_c_compressionLevel]:3}}),z.zstdDecompressSync]
  ]){
    const enc=[],dec=[]
    let size
    for(let trial=0;trial<4;trial++){
      const start=performance.now()
      const blobs=samples.map(b=>{if(b.length<1024)return b;const p=pack(b);return p.length<b.length?p:b})
      const mid=performance.now()
      const out=blobs.map((b,i)=>b===samples[i]?b:unpack(b))
      const end=performance.now()
      assert.deepEqual(out,samples)
      size=sum(blobs)
      if(trial){enc.push(mid-start);dec.push(end-mid)}
    }
    console.log(name,size,median(enc).toFixed(2),median(dec).toFixed(2))
  }
  // Use fresh timestamps for the search workload so archived examples stay eligible.
  for(const name of readdirSync(dir)){
    const path=join(dir,name),page=JSON.parse(read(path))
    page.stamp=Math.floor(Date.now()/1000)
    writeFileSync(path,JSON.stringify(page))
  }
  async function rounds(binary,queries) {
    const runs=[]
    for(let i=0;i<5;i++) runs.push(await latency(binary,queries))
    return [0,1].map(col=>median(runs.map(pair=>pair[col])))
  }
  run(exe,['search','http'],env)
  if(process.env.BASELINE_BINARY) console.log('old first/repeat ms',await rounds(resolve(process.env.BASELINE_BINARY)))
  console.log('new JSON first/repeat ms',await rounds(exe))
  console.log('compacted',run(exe,['compact'],env))
  console.log('new BSC first/repeat ms',await rounds(exe))
  const queries=['http','http response','http request','http header','http content','http status','http messages','http client']
  if(process.env.BSC_BASELINE) console.log('old BSC first/distinct ms',await rounds(resolve(process.env.BSC_BASELINE),queries))
  console.log('new BSC first/distinct ms',await rounds(exe,queries))
} finally {rmSync(home,{recursive:true,force:true})}
