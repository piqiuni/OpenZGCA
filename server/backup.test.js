import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { createBackup, restoreBackup, verifyBackup } from './backup.js'

async function put(path, content) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
}

test('backup verifies all persistent stores and restores to a fresh data directory', async t => {
  const root = await mkdtemp(join(tmpdir(), 'openzgca-backup-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'community')
  await put(join(source, 'tasks.json'), JSON.stringify([{
    id: 't1', files: [{ url: '/api/files/t1/a1' }],
  }]))
  await put(join(source, 'files', 't1', 'a1'), 'attachment')
  await put(join(source, 'files', 't1', 'partial.tmp'), 'excluded')
  await put(join(source, 'spaces.json'), JSON.stringify({
    changes: [], proposals: [{ id: 'p1', files: [{ url: '/api/spaces/p1/images/i1' }] }],
  }))
  await put(join(source, 'space-images', 'p1', 'i1'), 'image')
  await put(join(source, 'example-media', 'index.json'), JSON.stringify({
    tea: { published: true, items: [{ key: 'copy-1' }] },
  }))
  await put(join(source, 'example-media', 'copy-1'), 'media')
  await put(join(source, 'accounts.json'), '[]')
  await put(join(source, 'claims.json'), '{"claims":[]}')
  await put(join(source, 'floor-previews', 'preview.glb'), 'preview')
  await put(join(source, 'desk-designs', 'account.json'), '[]')
  await put(join(source, 'sessions', 'ignored.json'), 'session')

  const backup = join(root, 'backup')
  const manifest = await createBackup({ source, output: backup, mode: 'community', version: 'test' })
  assert.equal(manifest.mode, 'community')
  assert.equal(manifest.files.some(file => file.path === 'accounts.json'), true)
  assert.equal(manifest.files.some(file => file.path === 'floor-previews/preview.glb'), true)
  assert.equal(manifest.files.some(file => file.path.includes('sessions/')), false)
  assert.equal(manifest.files.some(file => file.path.endsWith('.tmp')), false)
  assert.equal((await verifyBackup(backup, { mode: 'community' })).totals.files, manifest.files.length)
  await assert.rejects(() => verifyBackup(backup, { mode: 'public' }), /备份模式/)

  const restored = join(root, 'restored')
  await restoreBackup({ backup, target: restored })
  assert.equal(await readFile(join(restored, 'files', 't1', 'a1'), 'utf8'), 'attachment')
  assert.equal(existsSync(join(restored, 'sessions')), false)
  assert.equal(existsSync(join(restored, 'files', 't1', 'partial.tmp')), false)

  await writeFile(join(backup, 'data', 'tasks.json'), '[]')
  await assert.rejects(() => verifyBackup(backup), /摘要不匹配/)
})

test('backup refuses output inside the source and rejects dangling references', async t => {
  const root = await mkdtemp(join(tmpdir(), 'openzgca-backup-bad-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'public')
  await put(join(source, 'tasks.json'), JSON.stringify([{
    id: 't1', files: [{ url: '/api/files/t1/missing' }],
  }]))
  await assert.rejects(() => createBackup({
    source, output: join(source, 'backup'), mode: 'public',
  }), /不能位于数据目录内/)
  await assert.rejects(() => createBackup({
    source, output: join(root, 'backup'), mode: 'public',
  }), /数据引用不完整/)
  assert.equal(existsSync(join(root, 'backup')), false)
})

test('backup command supports backup, verify and restore arguments', async t => {
  const root = await mkdtemp(join(tmpdir(), 'openzgca-backup-cli-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'public')
  await put(join(source, 'tasks.json'), '[]')
  const backup = join(root, 'snapshot')
  const restored = join(root, 'restored')
  const command = resolve(import.meta.dirname, 'backup.js')
  const run = values => spawnSync(process.execPath, [command, ...values], { encoding: 'utf8' })
  assert.equal(run(['backup', '--mode', 'public', '--data-dir', source, '--output', backup]).status, 0)
  assert.equal(run(['verify', backup, '--mode', 'public']).status, 0)
  assert.equal(run(['restore', backup, '--target', restored]).status, 0)
  assert.equal(await readFile(join(restored, 'tasks.json'), 'utf8'), '[]')
})
