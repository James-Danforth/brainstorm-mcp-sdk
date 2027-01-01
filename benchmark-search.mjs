import {execFileSync} from 'node:child_process'
import {mkdtempSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const binary = resolve(process.env.WEB_MCP_TEST_BINARY || 'dist/web-mcp.exe')
const queries = [
  ['python asyncio','https://docs.python.org/3/library/asyncio.html'],
  ['python pathlib','https://docs.python.org/3/library/pathlib.html'],
  ['rust ownership','https://doc.rust-lang.org/book/ch04-00-understanding-ownership.html'],
  ['react useState','https://react.dev/reference/react/useState']
]
for (const [query,url] of queries) {
  const times = []
  for (let i=0;i<10;i++) {
    const home = mkdtempSync(join(tmpdir(),'web-mcp-cold-'))
    try {
      const env = {...process.env, USERPROFILE:home, SEARXNG_URL:''}
      const start = performance.now()
      const data = execFileSync(binary,['search',query],{encoding:'utf8',env,windowsHide:true,timeout:15000})
      times.push(Math.round(performance.now()-start))
      assert.equal(JSON.parse(data).results[0].url,url)
      // Live requests would leave host timestamps, robots state or page files.
      assert.deepEqual(readdirSync(join(home,'.cache','web-mcp')),['search-v1'])
    } finally {
      rmSync(home,{recursive:true,force:true})
    }
  }
  const first = times[0]
  times.sort((a,b)=>a-b)
  console.log(query,{first,median:(times[4]+times[5])/2,max:times[9]})
}
