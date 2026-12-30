import { randomUUID } from 'node:crypto'

// Bambu Studio fetches the 3MF independently, without the browser's cookies.
// Keep a short-lived capability in RAM, never in the public asset directory.
const maxBytes = 24 * 1024 * 1024
const budget = 64 * 1024 * 1024
const entries = new Map()
let used = 0

function isPrintArchive(data) {
  // Only accept the three regular entries emitted by the print worker.
  const expected = new Set(['[Content_Types].xml','_rels/.rels','3D/3dmodel.model'])
  let offset = 0
  for (let i=0;i<3;i++) {
    if (offset+30>data.length || data.readUInt32LE(offset)!==0x04034b50) return false
    const nameSize = data.readUInt16LE(offset+26)
    if (!expected.delete(data.toString('utf8',offset+30,offset+30+nameSize))) return false
    if (data.readUInt32LE(offset+22)>240*1024*1024) return false
    offset += 30+nameSize+data.readUInt16LE(offset+28)+data.readUInt32LE(offset+18)
  }
  return offset+46<data.length && data.readUInt32LE(offset)===0x02014b50 &&
    data.readUInt32LE(data.length-22)===0x06054b50 && data.readUInt16LE(data.length-12)===3
}

export async function printTransfer(req,res,path) {
  res.setHeader('Cache-Control','private, no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  if (req.method==='GET' || req.method==='HEAD') {
    const data = entries.get(path)
    if (!data) return res.writeHead(404).end()
    res.writeHead(200,{'Content-Type':'model/3mf','Content-Length':data.length,
      'Content-Disposition':'attachment; filename="OpenZGCA.3mf"'})
    return res.end(req.method==='GET' ? data : undefined)
  }
  if (req.method!=='POST' || path!=='/api/print-transfer' || !req.headers.origin ||
      req.headers['content-type']!=='model/3mf') return res.writeHead(400).end()
  const size = Number(req.headers['content-length'])
  if (!Number.isSafeInteger(size) || size<100 || size>maxBytes) return res.writeHead(413).end()
  if (used+size>budget || entries.size>=24) return res.writeHead(429).end()
  used+=size
  let stored = false
  try {
    const data = Buffer.alloc(size)
    let offset = 0
    for await (const chunk of req) {
      if (chunk.length+offset>size) return res.writeHead(413).end()
      offset+=chunk.copy(data,offset)
    }
    if (offset!==size || !isPrintArchive(data)) return res.writeHead(400).end()
    const url = `/api/print-transfer/${randomUUID()}.3mf`
    entries.set(url,data)
    stored = true
    setTimeout(()=>{
      entries.delete(url)
      used-=size
    },120000).unref()
    res.writeHead(201,{'Content-Type':'application/json'})
    res.end(JSON.stringify({url}))
  } finally {
    if (!stored) used-=size
  }
}
