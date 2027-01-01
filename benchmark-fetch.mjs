// One fresh profile per run. Measure a single direct request per host.
import {execFileSync} from 'node:child_process'
import {mkdtempSync,statSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const binary=resolve(process.env.WEB_MCP_TEST_BINARY || 'dist/web-mcp.exe')
const home=mkdtempSync(join(tmpdir(),'web-mcp-fetch-'))
const env={...process.env,USERPROFILE:home}
try {
  for (const url of ['https://docs.python.org/3/library/asyncio.html','https://www.rfc-editor.org/rfc/rfc9110.html','https://www.w3.org/TR/PNG/','https://www.iana.org/help/example-domains']) {
    const key=createHash('sha256').update(new URL(url).hostname).digest('hex')
    const file=join(home,'.cache','web-mcp',key)
    const start=Date.now()
    let page
    try {
      page=JSON.parse(execFileSync(binary,['fetch',url],{encoding:'utf8',env,windowsHide:true,timeout:60000}))
    } catch (err) {
      console.error(url,err.stderr || err.message)
      process.exitCode=1
      continue
    }
    const end=Date.now()
    assert.equal(page.cached,false)
    assert(page.content && page.toc.length)
    const rules=Math.round(statSync(file+'.time').mtimeMs)
    const received=Math.round(statSync(file+'.tick').mtimeMs)
    console.log(url,{totalMs:end-start,rulesMs:rules-start,downloadMs:received-rules,processingMs:end-received})
  }
} finally {
  rmSync(home,{recursive:true,force:true})
}
