import { glob, readFile } from 'node:fs/promises'
import { formatMessages, transform } from 'esbuild'

const warnings = []
let count = 0
for await (const file of glob(['vite.config.js', '{src,server,tools}/**/*.{js,mjs,ts}'])) {
  const result = await transform(await readFile(file, 'utf8'), {
    loader: file.endsWith('.ts') ? 'ts' : 'js',
    sourcefile: file,
    target: 'es2022',
    logLevel: 'silent',
  })
  warnings.push(...result.warnings)
  count++
}
if (warnings.length) {
  console.error((await formatMessages(warnings, { kind: 'warning' })).join('\n'))
  process.exitCode = 1
} else {
  console.log(`lint OK: ${count} files without esbuild errors or warnings`)
}
