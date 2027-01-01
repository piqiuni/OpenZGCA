import { readdir, readFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { extname, join, relative, resolve } from 'node:path'
import { transform } from 'esbuild'

const root = resolve(import.meta.dirname, '..')
const mode = process.argv.includes('--typecheck') ? 'typecheck' : 'lint'
const execFileAsync = promisify(execFile)
const sourceRoots = ['src', 'server', 'tools']
const allowed = new Set(['.js', '.mjs', '.ts'])

async function collect(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.local') continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...await collect(path))
    else if (allowed.has(extname(entry.name))) files.push(path)
  }
  return files
}

const files = (await Promise.all(sourceRoots.map(name => collect(join(root, name)))))
  .flat()
  .filter(file => mode === 'lint' || extname(file) === '.ts')
  .sort()

const failures = []
for (const file of files) {
  try {
    const source = await readFile(file, 'utf8')
    await transform(source, {
      loader: extname(file) === '.ts' ? 'ts' : 'js',
      format: 'esm',
      target: 'es2022',
      sourcefile: relative(root, file),
      sourcemap: false,
      logLevel: 'silent',
    })
  } catch (error) {
    failures.push(`${relative(root, file)}: ${error?.message || error}`)
  }
}

if (failures.length) {
  console.error(`${mode} failed for ${failures.length} file(s)`)
  for (const failure of failures) console.error(`- ${failure}`)
  process.exitCode = 1
} else {
  if (mode === 'typecheck') {
    const tsc = join(root, 'node_modules', 'typescript', 'lib', 'tsc.js')
    const tsFiles = files.filter(file => extname(file) === '.ts')
    try {
      await execFileAsync(process.execPath, [
        tsc, '--noEmit', '--target', 'ES2022', '--module', 'ESNext',
        '--moduleResolution', 'bundler', '--strict', '--skipLibCheck',
        ...tsFiles,
      ], { cwd: root, windowsHide: true })
    } catch (error) {
      console.error(error?.stdout || '')
      console.error(error?.stderr || error?.message || error)
      process.exitCode = 1
      process.exit()
    }
  }
  const suffix = mode === 'typecheck'
    ? 'TypeScript syntax/transforms and strict noEmit checks verified with the repository toolchain.'
    : 'JavaScript and TypeScript syntax/transforms verified with the repository esbuild toolchain.'
  console.log(`${mode} OK: ${files.length} files. ${suffix}`)
}
