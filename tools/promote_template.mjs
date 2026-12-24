#!/usr/bin/env node
// Release reviewed submissions as reusable templates through the local admin API.
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    base: { type: 'string', default: 'http://127.0.0.1:4188' },
    manifest: { type: 'string' },
    id: { type: 'string' },
    title: { type: 'string' },
    category: { type: 'string' },
    'base-template': { type: 'string' },
    description: { type: 'string' },
  },
})

const base = values.base.replace(/\/$/, '')
let items
if (values.manifest) {
  const parsed = JSON.parse(await readFile(values.manifest, 'utf8'))
  items = Array.isArray(parsed) ? parsed : parsed.templates
  if (!Array.isArray(items) || !items.length) throw new Error('manifest 需要非空的模板数组')
} else if (values.id) {
  items = [{
    id: values.id, title: values.title, templateCategory: values.category,
    templateBase: values['base-template'], description: values.description,
  }]
} else {
  throw new Error('需要 --id 或 --manifest')
}

let failed = 0
for (const item of items) {
  const form = new FormData()
  for (const [key, value] of Object.entries({
    title: item.title, templateCategory: item.templateCategory, templateBase: item.templateBase,
    description: item.description, reuseConsent: '1',
  })) {
    if (value) form.append(key, String(value))
  }
  const response = await fetch(`${base}/api/community/tasks/${encodeURIComponent(item.id)}/promote-template`, {
    method: 'POST', headers: { Origin: base }, body: form, signal: AbortSignal.timeout(30000),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) {
    failed++
    console.error(`${item.id}: ${result.error || `请求失败 (${response.status})`}`)
    continue
  }
  console.log(`${item.id}: ${result.title} · ${result.templateCategory || result.templateBase} · v${result.modelVersion}`)
}
process.exitCode = failed ? 1 : 0
