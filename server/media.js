import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { rename, rm, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const script = join(import.meta.dirname, 'redact_media.py')
const imageExts = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif', '.tif', '.tiff', '.heic', '.heif'])
const videoExts = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v', '.3gp'])

export function classifyMedia(name = '', mime = '') {
  const ext = extname(name).toLowerCase()
  const type = String(mime || '').toLowerCase()
  if (imageExts.has(ext) || type.startsWith('image/')) return 'image'
  if (videoExts.has(ext) || type.startsWith('video/')) return 'video'
  return null
}

export async function redactMediaFile(filePath, name, mime, logger = console, web = false) {
  const media = classifyMedia(name, mime)
  if (!media) return null
  const ext = extname(name).toLowerCase() || (media === 'image' ? '.jpg' : '.mp4')
  const tempOut = `${filePath}.${randomUUID()}.redacted`
  const configured = process.env.OPENZGCA_PYTHON
  const python = configured || 'python'
  try {
    const args = [script, filePath, tempOut, media, ext, ...(web ? ['--web'] : [])]
    const options = { timeout: media === 'video' ? 180_000 : 60_000, maxBuffer: 1024 * 1024, windowsHide: true }
    let stdout
    try {
      ;({ stdout } = await execFileAsync(python, args, options))
    } catch (error) {
      if (!configured && error.code === 'ENOENT') {
        ;({ stdout } = await execFileAsync('python3', args, options))
      } else {
        throw error
      }
    }
    const info = JSON.parse(stdout.trim() || '{}')
    if (info.redacted) {
      await rename(tempOut, filePath)
      const size = (await stat(filePath)).size
      return {
        media,
        openSource: false,
        redacted: true,
        redactedRegions: Number(info.regions) || 0,
        exifStripped: Boolean(info.exifStripped),
        audioStripped: Boolean(info.audioStripped),
        redactionStatus: 'done',
        size,
      }
    }
    await rm(tempOut, { force: true })
    return {
      media,
      openSource: false,
      redacted: false,
      redactedRegions: 0,
      redactionStatus: 'manual-required',
      redactionNote: info.note || '未能自动打码，请人工复核脱敏',
    }
  } catch (error) {
    await rm(tempOut, { force: true })
    logger.warn?.(`Media redaction fallback for ${name}: ${error.message}`)
    return {
      media,
      openSource: false,
      redacted: false,
      redactedRegions: 0,
      redactionStatus: 'manual-required',
      redactionNote: '当前环境未启用自动打码，请人工复核脱敏',
    }
  }
}
