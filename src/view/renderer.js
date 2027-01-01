import * as T from 'three'

let renderer
let rendererMeta = { mode: 'none', software: false, antialias: false }

export function getRendererInfo() {
  return { ...rendererMeta }
}

export function getRenderer() {
  const result = requestRenderer()
  if (!result)
    throw new DOMException(
      '当前浏览器未启用 WebGL 2（3D 硬件加速）。可继续使用兼容图览、共建地图与 2D 校园游戏，或在 Chrome / Edge / Safari / Firefox 中开启图形加速后体验完整 3D。',
      'NotSupportedError',
    )
  return result
}

function acquireWebGL2Context() {
  if (typeof document === 'undefined') return null
  const attempts = [
    ['webgl2', { antialias: true, powerPreference: 'high-performance', alpha: false, failIfMajorPerformanceCaveat: false }],
    ['webgl2', { antialias: true, powerPreference: 'default', alpha: false, failIfMajorPerformanceCaveat: false }],
    ['webgl2', { antialias: false, powerPreference: 'low-power', alpha: false, failIfMajorPerformanceCaveat: false }],
    ['webgl2', { antialias: false, alpha: true, depth: true, stencil: false, failIfMajorPerformanceCaveat: false }],
    ['experimental-webgl2', { antialias: false, alpha: true, depth: true, stencil: false, failIfMajorPerformanceCaveat: false }],
  ]
  for (let i = 0; i < attempts.length; i++) {
    const [kind, opts] = attempts[i]
    const canvas = document.createElement('canvas')
    let gl = null
    try {
      gl = canvas.getContext(kind, opts)
    } catch {
      gl = null
    }
    if (gl) {
      const attrs = (() => {
        try { return gl.getContextAttributes?.() || opts } catch { return opts }
      })()
      return { canvas, gl, attrs, fallbackTier: i }
    }
  }
  return null
}

function detectReversedDepth(gl) {
  try {
    if (!gl.getExtension('EXT_clip_control')) return false
    const samples = gl.getInternalformatParameter?.(gl.RENDERBUFFER, gl.DEPTH_COMPONENT32F, gl.SAMPLES)
    return Boolean(samples && typeof samples.includes === 'function' && samples.includes(4))
  } catch {
    return false
  }
}

function detectSoftwareGl(gl) {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : (gl.getParameter(gl.RENDERER) || '')
    return /swiftshader|llvmpipe|software|warp|microsoft basic render|lavapipe|mesa/i.test(String(name))
  } catch {
    return false
  }
}

// An inlined campus module can be evaluated even when the user only wants a preview.
export function requestRenderer() {
  if (renderer) return renderer
  const acquired = acquireWebGL2Context()
  if (!acquired) return null
  const { canvas, gl, attrs, fallbackTier } = acquired
  const reversed = fallbackTier <= 1 && detectReversedDepth(gl)
  const software = detectSoftwareGl(gl)
  const baseOptions = {
    canvas,
    context: gl,
    antialias: Boolean(attrs.antialias),
    alpha: Boolean(attrs.alpha),
    powerPreference: attrs.powerPreference || 'default',
  }
  try {
    renderer = new T.WebGLRenderer({
      ...baseOptions,
      reversedDepthBuffer: reversed,
      logarithmicDepthBuffer: !reversed,
    })
  } catch {
    try {
      renderer = new T.WebGLRenderer({
        ...baseOptions,
        antialias: false,
        reversedDepthBuffer: false,
        logarithmicDepthBuffer: false,
        precision: 'mediump',
      })
    } catch {
      return null
    }
  }
  rendererMeta = {
    mode: fallbackTier === 0 ? 'webgl2-hd' : 'webgl2-compat',
    software,
    antialias: Boolean(attrs.antialias),
  }
  renderer.debug.checkShaderErrors = Boolean(import.meta.env?.DEV)
  renderer.shadowMap.enabled = !software
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.type = software ? T.BasicShadowMap : T.PCFSoftShadowMap
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault()
  })
  canvas.addEventListener('webglcontextrestored', () => {
    renderer.shadowMap.needsUpdate = true
  })
  return renderer
}
