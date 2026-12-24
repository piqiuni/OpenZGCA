import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { redactMediaFile } from './media.js'

const renameBackoffs = [20, 35, 50]

export async function renameWithRetry(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      if (!['EPERM', 'EBUSY'].includes(error.code) || attempt >= renameBackoffs.length) throw error
      await delay(renameBackoffs[attempt])
    }
  }
}

export async function stageUploadFiles(root, files, logger = console, { web = false } = {}) {
  const records = new Map()
  const get = file => {
    const entries = records.get(file)
    return entries?.shift()
  }
  if (!files.length) return { get, cleanup:async () => {} }
  const directory = join(root, `.staging-${randomUUID()}`)
  await mkdir(directory, { recursive:true, mode:0o700 })
  try {
    for (const file of files) {
      const path = join(directory, randomUUID())
      await pipeline(Readable.fromWeb(file.stream()), createWriteStream(path, { flags:'wx' }))
      const redaction = await redactMediaFile(path, file.name, file.type, logger, web)
      const entries = records.get(file) || []
      entries.push({ path, redaction })
      records.set(file, entries)
    }
  } catch (error) {
    await rm(directory, { recursive:true, force:true })
    throw error
  }
  return {
    get,
    cleanup:() => rm(directory, { recursive:true, force:true }),
  }
}

const shared = [
  'tasks.json',
  'files',
  'spaces.json',
  'space-images',
  'claims.json',
  'example-media',
  'floor-previews',
  'desks.json',
]

export const storageModes = {
  local: {
    defaultPath: '.local',
    stores: shared,
  },
  community: {
    defaultPath: '.local/community',
    stores: [...shared, 'accounts.json', 'desk-designs'],
  },
  public: {
    defaultPath: '.local/public',
    stores: shared,
  },
}

export function storageMode(mode) {
  const config = storageModes[mode]
  if (!config) throw Error('数据模式必须是 local、community 或 public')
  return config
}
