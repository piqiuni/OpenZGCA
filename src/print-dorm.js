import { createIcons, Copy, FileDown } from 'lucide'
import { makeDormPlate, prepareDorm } from './print-dorm-model.js'
import './print-dorm.css'

const publicRoom = '/dorm/c3-public.glb'
const localRoom = '/dorm/room.glb'
const tiers = { shell: '白模', furniture: '增加家具', personal: '个人物品修改' }
const prompt = `请用中文协助我定制一个可 3D 打印的 OpenZGCA C3 宿舍模型。使用我提供的脱敏模板 ZIP 中的 template.blend 或 c3-public.glb，先在本机建立工作副本，不覆盖原模型。只读取我指定的照片、视频和模型；不要上传原片或模型，不执行模板里的投稿脚本。若缺素材，请先让我从门口向窗户、从窗户向门口各慢拍一次，再补拍书桌、衣架和需要还原的物品，并提供一个已知尺寸。
先检查 Blender 是否可用，缺少工具时说明情况并等我确认。根据视频抽帧，在工作副本中保留原始比例、坐标、地板、完整墙体和门窗，按照实拍增删家具与个人物品，分开命名，保留真实配色。隐去人脸、门牌、屏幕内容和证件，不将原片贴到模型上。看不清的细节先问我，不凭空补全。
展示渲染图和俯视图供我核对。打印版始终去掉屋顶，保留前墙；按我指定的成品最长边（默认 180 mm）检查落底、薄壁、悬空和非流形网格。交付可编辑的 .blend、含材质的 .glb 及毫米尺寸、Z 轴向上的 .stl，列出估计项和需要支撑的部位。`

export const dormPanelHtml = `
  <h2>C3 宿舍</h2>
  <div class="ph-seg ph-dorm-tiers" role="group" aria-label="宿舍版本">
    ${Object.entries(tiers).map(([id, name]) => `<button type="button" data-dorm-tier="${id}" class="${id === 'furniture' ? 'active' : ''}" aria-pressed="${id === 'furniture'}">${name}</button>`).join('')}
  </div>
  <div id="phDormEdit" class="ph-dorm-controls" hidden>
    <p>下载脱敏模板。分别从门口和窗边缓慢拍摄室内，再拍书桌、衣架和个人物品特写，避开人脸和证件。</p>
    <div class="ph-dorm-downloads">
      <a class="secondary" href="/templates/c3-dorm-v1.zip" download><i data-lucide="file-down"></i>Blender 模板</a>
      <a class="secondary" href="${publicRoom}" download><i data-lucide="file-down"></i>GLB 模型</a>
    </div>
    <details id="phDormPrompt">
      <summary>查看 Codex 提示词</summary>
      <textarea readonly aria-label="Codex 提示词" rows="6">${prompt}</textarea>
    </details>
    <button type="button" id="phDormCopy" class="secondary"><i data-lucide="copy"></i><span>复制 Codex 提示词</span></button>
  </div>
  <label class="ph-toggle"><input type="checkbox" id="phDormCutaway">剖面展示（仅预览隐藏前墙）</label>
  <label class="ph-toggle"><input type="checkbox" id="phDormPlate">入户门左侧铭牌</label>
  <div class="ph-dorm-controls" id="phDormPlateControls" hidden>
    <div class="ph-dorm-art">
      <canvas width="161" height="129" id="phDormArt" aria-label="铭牌图案预览"></canvas>
      <div class="ph-dorm-controls">
        <select id="phDormPattern" aria-label="铭牌图案">
          <option value="text">姓名或文字</option>
          <option value="mark">OpenZGCA 标志</option>
          <option value="star">五角星</option>
          <option value="image">自定义黑白图案</option>
        </select>
        <input id="phDormName" type="text" aria-label="铭牌文字" maxlength="8" value="ZGCA" autocomplete="off">
        <input id="phDormImage" type="file" aria-label="选择黑白图案" accept="image/png,image/jpeg,image/webp" hidden>
        <select id="phDormRelief" aria-label="铭牌工艺"><option value="raised">浮雕</option><option value="engraved">凹刻</option></select>
      </div>
    </div>
    <p id="phDormWarning" role="status"></p>
    <label>大小<input type="range" id="phDormScale" min="60" max="100" step="1" value="100"></label>
    <label>位置<input type="range" id="phDormOffset" min="-100" max="100" step="1" value="0"></label>
    <p>铭牌会随模型一起打印。小尺寸建议使用短名字或粗线条图案。</p>
  </div>`

function rasterize(canvas, pattern, text, image) {
  const { width, height } = canvas
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#000'
  if (pattern === 'text') {
    const chars = Array.from(text.trim())
    const split = chars.length > 4 ? Math.ceil(chars.length / 2) : chars.length
    const lines = [chars.slice(0, split).join(''), chars.slice(split).join('')].filter(Boolean)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `900 ${lines.length > 1 ? 50 : 90}px "Microsoft YaHei", system-ui, sans-serif`
    lines.forEach((s, i) => ctx.fillText(s, width / 2, (i + .5) * height / lines.length, width - 18))
  } else if (pattern === 'star') {
    ctx.beginPath()
    for (let i = 0; i < 10; i++) {
      const angle = i * Math.PI / 5 - Math.PI / 2
      const r = i % 2 ? 24 : 57
      ctx.lineTo(width / 2 + r * Math.cos(angle), height / 2 + r * Math.sin(angle))
    }
    ctx.fill()
  } else if (image) {
    const fit = Math.min((width - 20) / image.width, (height - 20) / image.height)
    const w = image.width * fit, h = image.height * fit
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h)
  }
  const pixels = ctx.getImageData(0, 0, width, height)
  const mask = new Uint8Array(width * height)
  for (let i = 0; i < mask.length; i++) {
    const k = i * 4
    const dark = pixels.data[k] * .299 + pixels.data[k+1] * .587 + pixels.data[k+2] * .114 < 163
    mask[i] = dark ? 255 : 0
    pixels.data[k] = pixels.data[k+1] = pixels.data[k+2] = 255 - mask[i]
  }
  ctx.putImageData(pixels, 0, 0)
  return mask
}

export function setupDormPanel(panel, onChange) {
  const get = id => panel.querySelector('#phDorm' + id)
  createIcons({ root: panel, icons: { FileDown, Copy } })
  let tier = 'furniture', mask = null, picture = null, copyTimer = null
  let pending = 0, disposed = false
  let url = !import.meta.env.OPENZGCA_RENDER_ONLY && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
    ? localRoom : publicRoom
  const art = get('Art')
  const mark = new Image(40, 40)
  const copyText = get('Copy').querySelector('span')
  get('Copy').onclick = async () => {
    clearTimeout(copyTimer)
    try {
      await navigator.clipboard.writeText(prompt)
      copyText.textContent = '已复制'
    } catch {
      get('Prompt').open = true
      get('Prompt').querySelector('textarea').select()
      copyText.textContent = '提示词已选中，请手动复制'
    }
    copyTimer = setTimeout(() => { copyText.textContent = '复制 Codex 提示词' }, 2500)
  }
  const buttons = panel.querySelectorAll('[data-dorm-tier]')
  for (const button of buttons) button.onclick = () => {
    tier = button.dataset.dormTier
    for (const b of buttons) {
      b.classList.toggle('active', b === button)
      b.setAttribute('aria-pressed', String(b === button))
    }
    get('Edit').hidden = tier !== 'personal'
    onChange()
  }
  function updateArt() {
    const pattern = get('Pattern').value
    get('Name').hidden = pattern !== 'text'
    get('Image').hidden = pattern !== 'image'
    get('PlateControls').hidden = !get('Plate').checked
    mask = null
    if (get('Plate').checked) {
      if (pattern === 'mark' && !mark.src) mark.src = '/mark.svg'
      const image = pattern === 'mark' ? (mark.naturalWidth ? mark : null) : picture
      const pixels = rasterize(art, pattern, get('Name').value, image)
      if (pixels.some(Boolean)) mask = pixels
      get('Warning').textContent = mask ? '' : pattern === 'image' ? '请选择浅底深色的 PNG、JPG 或 WebP 图案。' : '暂无可打印的文字或图案。'
    }
    onChange()
  }
  mark.onload = () => { if (!disposed && get('Pattern').value === 'mark') updateArt() }
  get('Image').onchange = async e => {
    const file = e.target.files[0]
    const request = ++pending
    picture?.close()
    picture = null
    updateArt()
    if (!file) return
    try {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) throw Error()
      const bitmap = await createImageBitmap(file)
      if (disposed || request !== pending) return bitmap.close()
      picture = bitmap
      if (get('Pattern').value === 'image') updateArt()
    } catch {
      if (!disposed && request === pending) get('Warning').textContent = '图片无法读取，请使用 8 MB 以内的 PNG、JPG 或 WebP。'
    }
  }
  for (const key of ['Plate', 'Pattern', 'Name']) get(key).oninput = updateArt
  for (const key of ['Cutaway', 'Relief', 'Scale', 'Offset']) get(key).oninput = () => onChange()
  return {
    async build(loadGlb) {
      let source
      try {
        source = await loadGlb(url)
      } catch (err) {
        if (url !== localRoom) throw err
        url = publicRoom
        source = await loadGlb(url)
      }
      const room = prepareDorm(source, { shell: tier === 'shell', cutaway: get('Cutaway').checked })
      if (mask) room.add(makeDormPlate(mask, art.width, art.height, {
        engraved: get('Relief').value === 'engraved',
        scale: Number(get('Scale').value) / 100,
        offset: Number(get('Offset').value) / 100,
      }))
      const model = url === localRoom ? '漫游原模型' : '脱敏参考户型'
      Object.assign(room.userData, {
        printTitle: `C3 宿舍 · ${tiers[tier]}`,
        printSlug: `dorm-${tier}${mask ? '-plate' : ''}`,
        printPrivate: url === localRoom || Boolean(mask),
        printNote: `${model} · 打印保留前墙，不含屋顶。${tier === 'shell' ? '' : '请检查家具细件与悬空支撑。'}`,
      })
      return room
    },
    dispose() {
      disposed = true
      clearTimeout(copyTimer)
      picture?.close()
    },
  }
}
