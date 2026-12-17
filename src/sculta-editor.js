import { parseParts, serializeParts, sourceLimit, partLimit } from '../server/sculta-source.js'
import { apiUrl } from './api.js'
import './sculta.css'
import { templates } from '../tools/sculta/templates.js'

const presets = {
  'C3 宿舍':templates['c3-dorm-v1'],
  单工位:templates['desk-single'],
  三联排工位:templates['desk-row3'],
  雨棚:`roof = box(4,2,0.12,at=(0,0,3.06)) | mat("steel",color=(0.12,0.38,0.48),metallic=0.35)
beam = box(3.8,0.18,0.16,at=(0,0.55,2.92)) | mat("frame",color=(0.11,0.18,0.23))
left = cyl(0.08,2.84,at=(-1.76,0.55,1.42)) | mat("frame",color=(0.11,0.18,0.23))
right = cyl(0.08,2.84,at=(1.76,0.55,1.42)) | mat("frame",color=(0.11,0.18,0.23))`,
  教学楼:`building = box(20,9,8,at=(0,0,4)) | mat("brick",color=(0.66,0.38,0.23))
roof = box(20.5,9.5,0.35,at=(0,0,8.175)) | mat("trim",color=(0.8,0.8,0.75))
upper = box(18,0.1,1.9,at=(0,-4.5,6)) | mat("glass",color=(0.13,0.28,0.36))
lower = box(18,0.1,1.9,at=(0,-4.5,2)) | mat("glass",color=(0.13,0.28,0.36))
door = box(3,0.3,3.2,at=(0,-4.6,1.6)) | mat("door",color=(0.07,0.12,0.16))
awning = box(4,2,0.2,at=(0,-5.4,3.3)) | mat("trim",color=(0.8,0.8,0.75))`,
  书桌:`top = box(1.4,0.7,0.05,at=(0,0,0.725)) | mat("wood",color=(0.64,0.36,0.16))
left = box(0.055,0.62,0.7,at=(-0.63,0,0.35)) | mat("side",color=(0.22,0.31,0.38))
right = box(0.055,0.62,0.7,at=(0.63,0,0.35)) | mat("side",color=(0.22,0.31,0.38))
back = box(1.2,0.04,0.29,at=(0,0.29,0.52)) | mat("side",color=(0.22,0.31,0.38))`,
  房间:`floor = box(5,4,0.12,at=(0,0,0.06)) | mat("flooring",color=(0.53,0.35,0.22))
back = box(5,0.12,2.8,at=(0,1.94,1.52)) | mat("wall",color=(0.76,0.79,0.76))
left = box(0.12,3.88,2.8,at=(-2.44,-0.06,1.52)) | mat("accent",color=(0.25,0.52,0.56))
desk = box(1.5,0.7,0.75,at=(-1.5,1.48,0.495)) | mat("wood",color=(0.74,0.49,0.28))`,
}

export const modelEditor = `<sculta-editor hidden>
  <div class="filters"><button type="button" data-light>Sculta 轻量建模</button><button type="button" data-file>上传 GLB</button></div>
  <fieldset>
    <div class="sc-tools">
      <select aria-label="建模模板" data-preset>${Object.keys(presets).map(k=>`<option>${k}</option>`).join('')}<option disabled>自定义</option></select>
      <button type="button" data-import title="打开 Sculta 源文件" aria-label="打开 Sculta 源文件"><i data-lucide="upload"></i></button>
      <input type="file" accept=".sculta" hidden>
      <button type="button" data-source title="下载 Sculta 源文件" aria-label="下载 Sculta 源文件"><i data-lucide="file-down"></i></button>
      <button type="button" data-export title="导出 GLB"><i data-lucide="box"></i>GLB</button>
      <button type="button" data-usd title="下载 Isaac Sim 场景与物理、语义清单"><i data-lucide="file-down"></i>USD</button>
    </div>
    <canvas aria-label="Sculta 模型预览"></canvas>
    <small role="status"></small>
    <div class="sc-tools" data-controls>
      <select aria-label="部件" data-part></select>
      <select aria-label="形状" data-shape><option value="box">长方体</option><option value="cyl">圆柱</option><option value="sphere">球体</option></select>
      <input type="color" aria-label="部件颜色" title="部件颜色">
      <button type="button" data-add title="复制部件" aria-label="复制部件"><i data-lucide="plus"></i></button>
      <button type="button" data-remove title="删除部件" aria-label="删除部件"><i data-lucide="minus"></i></button>
    </div>
    <div class="numbers" data-size></div><div class="numbers" data-at></div>
    <details><summary>Sculta 源文件</summary><textarea aria-label="Sculta 源文件" rows="7" maxlength="${sourceLimit}" spellcheck="false"></textarea></details>
    <small>单位 m · 源文件仅投稿人和审核员可见 · <a target="_blank" rel="noopener" href="/licenses/sculta.txt">Sculta 许可</a></small>
  </fieldset>
</sculta-editor>`

function download(blob, name) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}

class ScultaEditor extends HTMLElement {
  setup(form, task, indoor = false) {
    const get = key=>this.querySelector(key)
    const preset = get('[data-preset]'), source = get('textarea'), part = get('[data-part]')
    const status = get('[role=status]'), block = get('fieldset')
    const usd = get('[data-usd]')
    const shape = get('[data-shape]'), color = get('input[type=color]')
    const original = task?.files.find(f=>f.sculta && f.modelVersion===task.modelVersion)
    const uploads = [...form.querySelectorAll('[name=files]')]
    let light = !task?.modelUrl || Boolean(original)
    let revision = 0, worker, preview, timeout, timer, result, parts
    const current = id=>id===revision && this.isConnected && !block.disabled
    const message = (text,error=false)=>{
      status.textContent = text
      status.classList.toggle('sc-error',error)
    }
    const reset = ()=>{
      clearTimeout(timer)
      clearTimeout(timeout)
      result = null
      usd.disabled = get('[data-export]').disabled = true
      delete this.dataset.ready
      return ++revision
    }
    this.stop = ()=>{
      reset()
      worker?.terminate()
      preview?.dispose()
      worker = preview = null
    }
    const failed = error=>{
      this.stop()
      message(error || 'Sculta 载入失败，可切换至 GLB 上传',true)
    }
    const changed = (updateInputs=false)=>{
      source.value = serializeParts(parts)
      preset.value = '自定义'
      if (updateInputs) editPart()
      schedule(false)
    }
    function editPart() {
      const selected = parts[part.selectedIndex]
      get('[data-add]').disabled = parts.length>=partLimit
      get('[data-remove]').disabled = parts.length<=1
      shape.disabled = color.disabled = false
      shape.value = selected.shape
      color.value = '#'+(selected.color || [.5,.5,.5]).map(v=>Math.round(v*255).toString(16).padStart(2,'0')).join('')
      color.oninput = ()=>{
        selected.color = color.value.slice(1).match(/../g).map(v=>Number((parseInt(v,16)/255).toFixed(5)))
        selected.material = `paint${part.selectedIndex+1}`
        changed()
      }
      shape.onchange = ()=>{
        const [width,depth,height] = selected.shape==='box' ? selected.size :
          [2*selected.size[0],2*selected.size[0],selected.size[1] ?? 2*selected.size[0]]
        const radius = Math.max(.001,Math.min(width,depth)/2)
        const sizes = {box:[width,depth,height],cyl:[radius,height],sphere:[radius]}
        selected.shape = shape.value
        selected.size = sizes[shape.value].map(n=>Number(Math.min(500,n).toFixed(6)))
        changed(true)
      }
      for (const [key,labels] of [['size', {box:['宽','深','高'],cyl:['半径','高'],sphere:['半径']}[selected.shape]],['at',['中心 X','中心 Y','中心 Z']]]) {
        get(`[data-${key}]`).replaceChildren(...labels.map((label,i)=>{
          const row = document.createElement('label')
          row.innerHTML = `${label}<input type="number" step="any" required min="${key==='size' ? .001 : -500}" max="500">`
          const input = row.querySelector('input')
          input.value = selected[key][i]
          input.oninput = ()=>{
            if (!input.validity.valid) { reset(); message('请核对部件参数',true); return }
            selected[key][i] = input.valueAsNumber
            changed()
          }
          return row
        }))
      }
    }
    part.onchange = editPart
    get('[data-add]').onclick = ()=>{
      const copy = structuredClone(parts[part.selectedIndex])
      let n = 1
      while (parts.some(p=>p.name===`part${n}`)) n++
      copy.name = `part${n}`
      copy.at[0] = Number(Math.min(500,copy.at[0]+.25).toFixed(6))
      parts.push(copy)
      part.add(new Option(copy.name))
      part.selectedIndex = parts.length-1
      changed(true)
    }
    get('[data-remove]').onclick = ()=>{
      const index = part.selectedIndex
      parts.splice(index,1)
      part.remove(index)
      part.selectedIndex = Math.min(index,parts.length-1)
      changed(true)
    }
    const schedule = (refresh=true)=>{
      const id = reset()
      message('正在生成模型…')
      if (refresh) {
        try {
          parts = parseParts(source.value)
          get('[data-controls]').hidden = false
          part.replaceChildren(...parts.map(p=>new Option(p.name)))
          editPart()
        } catch {
          // Rich Sculta programs must never be flattened by form controls.
          get('[data-controls]').hidden = true
          get('details').open = true
          part.replaceChildren()
          get('[data-add]').disabled = get('[data-remove]').disabled = shape.disabled = color.disabled = true
          get('[data-size]').replaceChildren()
          get('[data-at]').replaceChildren()
        }
      }
      timer = setTimeout(async ()=>{
        try {
          const {createPreview} = await import('./sculta-preview.js')
          if (!current(id)) return
          preview ??= createPreview(get('canvas'))
          worker ??= new Worker(new URL('./sculta-worker.js',import.meta.url),{type:'module'})
          worker.onerror = ()=>failed()
          worker.onmessage = async ({data})=>{
            if (!current(data.revision)) return
            clearTimeout(timeout)
            if (data.archive || data.simulation) {
              usd.disabled = false
              if (data.error || data.hash!==result?.hash) return message(data.error || '请重新生成模型',true)
              download(new Blob([data.archive],{type:'application/zip'}),'simulation.zip')
              return message('仿真包已导出 · USD / 物理 / 语义')
            }
            if (data.error) return failed(data.error)
            try {
              await preview.update(data.glb.buffer,()=>current(data.revision))
              if (!current(data.revision)) return
              result = {source:source.value,...data}
              this.dataset.ready = 'true'
              usd.disabled = get('[data-export]').disabled = false
              message(`${data.stats.draws} 个部件 · ${data.stats.triangles} 个三角面 · ${(data.glb.length/1024).toFixed(1)} KiB`)
            } catch (error) { if (current(data.revision)) failed(error.message) }
          }
          timeout = setTimeout(()=>failed('预览超时，请重试或切换至 GLB 上传'),20000)
          worker.postMessage({revision:id,source:source.value})
        } catch (error) { if (current(id)) failed(error.message) }
      },180)
    }
    const load = async (read)=>{
      const id = reset()
      get('[data-add]').disabled = get('[data-remove]').disabled = shape.disabled = color.disabled = true
      message('正在读取源文件…')
      try {
        const file = await read()
        if (!file.size || file.size>sourceLimit) throw Error('请打开 64 KiB 以内的 Sculta 源文件')
        const text = await file.text()
        if (!current(id)) return
        preset.value = '自定义'
        source.value = text
        schedule()
      } catch (error) { if (current(id)) failed(error.message) }
    }
    source.oninput = ()=>{ preset.value = '自定义'; schedule() }
    preset.value = indoor ? '书桌' : '雨棚'
    preset.onchange = ()=>{ source.value = presets[preset.value]; schedule() }
    this.template = key=>{
      source.value = templates[key]
      preset.value = Object.keys(presets).find(k=>presets[k]===source.value) || '自定义'
      if (!this.hidden && !block.disabled) schedule()
    }
    const input = get('input[type=file]')
    get('[data-import]').onclick = ()=>input.click()
    input.onchange = ()=>{ if (input.files[0]) load(()=>input.files[0]); input.value='' }
    get('[data-source]').onclick = ()=>download(new Blob([source.value]),'model.sculta')
    get('[data-export]').onclick = ()=>download(new Blob([result.glb],{type:'model/gltf-binary'}),'model.glb')
    usd.onclick = ()=>{
      usd.disabled = true
      message('正在生成仿真场景…')
      timeout = setTimeout(()=>failed('仿真导出超时，请拆分模型'),20000)
      worker.postMessage({source:result.source,revision,simulation:true})
    }
    this.enable = enabled=>{
      this.hidden = !enabled
      const active = enabled && light
      get('[data-light]').classList.toggle('selected',light)
      get('[data-file]').classList.toggle('selected',!light)
      block.hidden = block.disabled = !active
      for (const upload of uploads) upload.closest('label').hidden = upload.disabled = active
      if (form.querySelector('#modelHint')) form.querySelector('#modelHint').hidden = !enabled || light
      if (!active) { this.stop(); return }
      if (source.value) schedule()
      else if (original) load(async ()=>{
        const response = await fetch(apiUrl(original.url))
        if (!response.ok) throw Error('未能读取原版 Sculta 源文件')
        return response.blob()
      })
      else preset.onchange()
    }
    get('[data-light]').onclick = ()=>{ light = true; this.enable(true) }
    get('[data-file]').onclick = ()=>{ light = false; this.enable(true) }
    this.appendModel = data=>{
      if (block.disabled) return true
      if (!result || result.source!==source.value) return false
      data.set('files',new File([result.source],'model.sculta',{type:'text/plain'}))
      data.set('modelSha256',result.hash)
      return true
    }
  }
  disconnectedCallback() { this.stop?.() }
}
customElements.define('sculta-editor',ScultaEditor)
