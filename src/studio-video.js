import { muxMp4, muxWebm } from './studio-muxer.js'

const H264_CODECS = {
  uhd: ['avc1.640033', 'avc1.4d0033', 'avc1.42e033'],
  hd60: ['avc1.64002a', 'avc1.4d002a', 'avc1.42e02a'],
  hd: ['avc1.640028', 'avc1.4d0028', 'avc1.42001f'],
}

const WEBM_CODECS = [
  { codec: 'vp09.00.41.08', codecId: 'V_VP9' },
  { codec: 'vp09.00.31.08', codecId: 'V_VP9' },
  { codec: 'vp8', codecId: 'V_VP8' },
]

function evenDims(width, height) {
  return {
    width: Math.max(2, Math.floor(Number(width) || 1280) & ~1),
    height: Math.max(2, Math.floor(Number(height) || 720) & ~1),
  }
}

function normalizeDescription(desc) {
  if (!desc) return null
  if (desc instanceof Uint8Array) return new Uint8Array(desc)
  if (desc instanceof ArrayBuffer) return new Uint8Array(desc.slice(0))
  if (ArrayBuffer.isView(desc)) return new Uint8Array(desc.buffer.slice(desc.byteOffset, desc.byteOffset + desc.byteLength))
  return null
}

function h264Candidates(width, height, fps) {
  if (width * height > 1920 * 1088) return H264_CODECS.uhd
  if (fps > 30) return H264_CODECS.hd60
  return H264_CODECS.hd
}

async function probeWebCodecs(width, height, fps, bitrate, codec, extra = {}) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null
  for (const latencyMode of ['realtime', 'quality']) {
    const config = {
      codec,
      width,
      height,
      bitrate: Math.max(500_000, Math.round(bitrate)),
      framerate: fps,
      latencyMode,
      ...extra,
    }
    try {
      const support = await VideoEncoder.isConfigSupported(config)
      if (support?.supported) return support.config || config
    } catch {
      // Try next candidate.
    }
  }
  return null
}

function pickMediaRecorderMime(preferFormat = 'auto') {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return ''
  const mp4Mimes = ['video/mp4;codecs=avc1.42E01E', 'video/mp4']
  const webmMimes = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
  const ordered = preferFormat === 'mp4'
    ? [...mp4Mimes, ...webmMimes]
    : preferFormat === 'webm'
      ? [...webmMimes, ...mp4Mimes]
      : [...mp4Mimes, ...webmMimes]
  return ordered.find(mime => {
    try { return MediaRecorder.isTypeSupported(mime) } catch { return false }
  }) || ''
}

export async function detectExportCapabilities({ width = 1280, height = 720, fps = 24, bitrate = 5_000_000 } = {}) {
  const dims = evenDims(width, height)
  let mp4 = null
  for (const codec of h264Candidates(dims.width, dims.height, fps)) {
    const cfg = await probeWebCodecs(dims.width, dims.height, fps, bitrate, codec, { avc: { format: 'avc' } })
    if (cfg) {
      mp4 = { config: cfg, codec, label: `WebCodecs MP4 (${codec})` }
      break
    }
  }
  let webm = null
  for (const candidate of WEBM_CODECS) {
    const cfg = await probeWebCodecs(dims.width, dims.height, fps, bitrate, candidate.codec)
    if (cfg) {
      webm = { config: cfg, codec: candidate.codec, codecId: candidate.codecId, label: `WebCodecs WebM (${candidate.codecId})` }
      break
    }
  }
  const recorderMime = pickMediaRecorderMime('auto')
  return {
    mp4,
    webm,
    recorderMime,
    summary: mp4
      ? `支持 ${mp4.label}${webm ? ' / WebM' : ''}`
      : webm
        ? `支持 ${webm.label}`
        : recorderMime
          ? `回退录屏模式 (${recorderMime})`
          : '当前浏览器不支持视频编码，可导出静帧 PNG 或 Blender 工程包',
  }
}

function abortError() {
  return new DOMException('Export cancelled', 'AbortError')
}

function yieldEventLoop() {
  return new Promise(resolve => setTimeout(resolve, 0))
}

async function waitEncoderQueue(encoder, limit = 8) {
  let guard = 0
  while (encoder.encodeQueueSize >= limit && encoder.state === 'configured' && guard < 200) {
    await new Promise(resolve => setTimeout(resolve, 8))
    guard++
  }
}

async function encodeWithWebCodecs({
  mode,
  config,
  codecId,
  width,
  height,
  fps,
  totalFrames,
  lookFilter,
  renderFrame,
  signal,
  onProgress,
  exportCanvas,
  exportCtx,
}) {
  const samples = []
  let description = null
  let encoderError = null
  const encoder = new VideoEncoder({
    output(chunk, metadata) {
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      samples.push({
        data,
        timestamp: chunk.timestamp,
        duration: chunk.duration,
        isKeyframe: chunk.type === 'key',
      })
      if (!description && metadata?.decoderConfig?.description) {
        description = normalizeDescription(metadata.decoderConfig.description)
      }
    },
    error(err) {
      encoderError = err instanceof Error ? err : new Error(String(err || 'VideoEncoder error'))
    },
  })

  try {
    encoder.configure(config)
    const frameDurationUs = Math.round(1_000_000 / fps)
    const keyInterval = Math.max(1, Math.round(fps * 2))

    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) throw abortError()
      if (encoderError) throw encoderError

      const timeSec = i / fps
      const sourceCanvas = await renderFrame(timeSec, i, totalFrames)
      exportCtx.filter = lookFilter && lookFilter !== 'none' ? lookFilter : 'none'
      exportCtx.clearRect(0, 0, width, height)
      exportCtx.drawImage(sourceCanvas, 0, 0, width, height)
      exportCtx.filter = 'none'

      const timestampUs = Math.round((i * 1_000_000) / fps)
      const frame = new VideoFrame(exportCanvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      })
      try {
        encoder.encode(frame, { keyFrame: i === 0 || i % keyInterval === 0 })
      } finally {
        frame.close()
      }

      if (encoder.encodeQueueSize >= 8) await waitEncoderQueue(encoder, 6)
      onProgress?.({
        frame: i + 1,
        totalFrames,
        phase: 'rendering',
        timeSec,
      })
      await yieldEventLoop()
    }

    if (signal?.aborted) throw abortError()
    onProgress?.({ frame: totalFrames, totalFrames, phase: 'muxing', timeSec: totalFrames / fps })
    await encoder.flush()
    if (encoderError) throw encoderError
    if (!samples.length) throw new Error('编码器未输出任何视频帧')

    if (mode === 'mp4') {
      if (!description || description.byteLength === 0) {
        const missing = new Error('H.264 编码器未提供 avcC decoderConfig')
        missing.code = 'MISSING_AVCC'
        throw missing
      }
      const bytes = muxMp4({ width, height, fps, description, samples })
      return {
        blob: new Blob([bytes], { type: 'video/mp4' }),
        extension: 'mp4',
        mimeType: 'video/mp4',
        encoderLabel: `WebCodecs MP4 (${config.codec})`,
      }
    }
    const bytes = muxWebm({ width, height, fps, codecId, samples })
    return {
      blob: new Blob([bytes], { type: 'video/webm' }),
      extension: 'webm',
      mimeType: 'video/webm',
      encoderLabel: `WebCodecs WebM (${codecId})`,
    }
  } finally {
    try {
      if (encoder.state !== 'closed') encoder.close()
    } catch {
      // Already closed.
    }
  }
}

async function encodeWithMediaRecorder({
  mimeType,
  width,
  height,
  fps,
  bitrate,
  totalFrames,
  lookFilter,
  renderFrame,
  signal,
  onProgress,
  exportCanvas,
  exportCtx,
}) {
  const stream = exportCanvas.captureStream(0)
  const track = stream.getVideoTracks()[0]
  const chunks = []
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: Math.max(500_000, Math.round(bitrate)),
  })
  recorder.ondataavailable = event => {
    if (event.data && event.data.size > 0) chunks.push(event.data)
  }
  const stopped = new Promise((resolve, reject) => {
    recorder.onstop = resolve
    recorder.onerror = event => reject(event.error || new Error('MediaRecorder 编码失败'))
  })

  recorder.start()
  try {
    const frameIntervalMs = 1000 / fps
    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) throw abortError()
      const timeSec = i / fps
      const sourceCanvas = await renderFrame(timeSec, i, totalFrames)
      exportCtx.filter = lookFilter && lookFilter !== 'none' ? lookFilter : 'none'
      exportCtx.clearRect(0, 0, width, height)
      exportCtx.drawImage(sourceCanvas, 0, 0, width, height)
      exportCtx.filter = 'none'
      track?.requestFrame?.()
      onProgress?.({ frame: i + 1, totalFrames, phase: 'rendering', timeSec })
      await new Promise(resolve => setTimeout(resolve, Math.max(4, Math.min(34, frameIntervalMs))))
    }
    if (signal?.aborted) throw abortError()
    onProgress?.({ frame: totalFrames, totalFrames, phase: 'muxing', timeSec: totalFrames / fps })
    recorder.stop()
    await stopped
    const extension = mimeType.includes('mp4') ? 'mp4' : 'webm'
    const baseMime = extension === 'mp4' ? 'video/mp4' : 'video/webm'
    return {
      blob: new Blob(chunks, { type: baseMime }),
      extension,
      mimeType: baseMime,
      encoderLabel: `MediaRecorder (${mimeType})`,
    }
  } finally {
    if (recorder.state !== 'inactive') {
      try { recorder.stop() } catch {}
    }
    stream.getTracks().forEach(t => t.stop())
  }
}

export async function exportStudioVideo({
  width = 1280,
  height = 720,
  fps = 24,
  bitrate = 5_000_000,
  totalDuration = 4,
  preferFormat = 'auto',
  lookFilter = 'none',
  renderFrame,
  signal,
  onProgress,
}) {
  if (typeof renderFrame !== 'function') throw new Error('缺少渲染回调函数。')
  const dims = evenDims(width, height)
  const safeFps = Math.max(12, Math.min(60, Math.round(Number(fps) || 24)))
  const safeDuration = Math.max(0.5, Number(totalDuration) || 4)
  const totalFrames = Math.max(2, Math.ceil(safeDuration * safeFps))
  const started = performance.now()

  const caps = await detectExportCapabilities({ width: dims.width, height: dims.height, fps: safeFps, bitrate })
  const exportCanvas = document.createElement('canvas')
  exportCanvas.width = dims.width
  exportCanvas.height = dims.height
  const exportCtx = exportCanvas.getContext('2d')
  if (!exportCtx) throw new Error('无法创建 2D 导出画布。')

  const attempts = []
  if (preferFormat === 'webm') {
    if (caps.webm) attempts.push({ kind: 'webcodecs', mode: 'webm', info: caps.webm })
    if (caps.mp4) attempts.push({ kind: 'webcodecs', mode: 'mp4', info: caps.mp4 })
  } else {
    if (caps.mp4) attempts.push({ kind: 'webcodecs', mode: 'mp4', info: caps.mp4 })
    if (caps.webm) attempts.push({ kind: 'webcodecs', mode: 'webm', info: caps.webm })
  }
  const recorderMime = pickMediaRecorderMime(preferFormat)
  if (recorderMime) attempts.push({ kind: 'recorder', mimeType: recorderMime })
  if (!attempts.length) {
    throw new Error('当前浏览器既不支持 WebCodecs 也不支持 MediaRecorder，请改用静帧 PNG 或导出 Blender 工程包。')
  }

  let lastError = null
  for (const attempt of attempts) {
    if (signal?.aborted) throw abortError()
    try {
      const result = attempt.kind === 'webcodecs'
        ? await encodeWithWebCodecs({
          mode: attempt.mode,
          config: attempt.info.config,
          codecId: attempt.info.codecId,
          width: dims.width,
          height: dims.height,
          fps: safeFps,
          totalFrames,
          lookFilter,
          renderFrame,
          signal,
          onProgress,
          exportCanvas,
          exportCtx,
        })
        : await encodeWithMediaRecorder({
          mimeType: attempt.mimeType,
          width: dims.width,
          height: dims.height,
          fps: safeFps,
          bitrate,
          totalFrames,
          lookFilter,
          renderFrame,
          signal,
          onProgress,
          exportCanvas,
          exportCtx,
        })
      return {
        ...result,
        frameCount: totalFrames,
        width: dims.width,
        height: dims.height,
        fps: safeFps,
        durationSec: totalFrames / safeFps,
        elapsedMs: Math.round(performance.now() - started),
      }
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) throw abortError()
      lastError = err
      console.warn('Video export attempt failed, trying fallback:', attempt, err)
    }
  }
  throw lastError || new Error('视频导出失败。')
}

export async function exportStillPng({ width = 1920, height = 1080, lookFilter = 'none', renderFrame }) {
  const dims = evenDims(width, height)
  const canvas = document.createElement('canvas')
  canvas.width = dims.width
  canvas.height = dims.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 2D 导出画布。')
  const sourceCanvas = await renderFrame()
  ctx.filter = lookFilter && lookFilter !== 'none' ? lookFilter : 'none'
  ctx.drawImage(sourceCanvas, 0, 0, dims.width, dims.height)
  ctx.filter = 'none'
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob)
      else reject(new Error('PNG 编码失败。'))
    }, 'image/png')
  })
}
