// The form editor round-trips the simple subset. Sources with operations,
// named dimensions or simulation labels stay in source mode.
export const sourceLimit = 64 * 1024
export const partLimit = 128
const statement = /^([A-Za-z][A-Za-z0-9_]{0,39})=(box|cyl|sphere)\(([\d.,]+),at=\(([-\d.,]+)\)\)(?:\|mat\("([A-Za-z][A-Za-z0-9_]{0,39})",color=\(([\d.,]+)\)(?:,metallic=([\d.]+))?\))?$/
const dimensionsPerShape = {box:3, cyl:2, sphere:1}

export function parseParts(source) {
  if (typeof source !== 'string' || new TextEncoder().encode(source).length > sourceLimit) {
    throw Error('Sculta 源文件不能超过 64 KiB')
  }
  const parts = [], names = new Set()
  for (const [index, raw] of source.split('\n').entries()) {
    if (!raw.trim()) continue
    if (parts.length === partLimit) throw Error(`最多 ${partLimit} 个部件`)
    const line = `第 ${index+1} 行`
    const match = statement.exec(raw.replace(/[ \t\r]/g,''))
    if (!match) throw Error(`${line} 需要 box、cyl 或 sphere 的尺寸、中心坐标和可选材质`)
    const [,name,shape,size,at,material,color,metallic] = match
    if (names.has(name)) throw Error(`${line} 部件名称重复`)
    names.add(name)
    function numbers(value, count, min, max) {
      const fields = value.split(',')
      if (fields.length !== count || fields.some(v=>!/^[-]?\d{1,3}(?:\.\d{1,6})?$/.test(v) || +v<min || +v>max)) {
        throw Error(`${line} 需要 ${count} 个 ${min} 到 ${max} 之间的数值`)
      }
      return fields.map(Number)
    }
    parts.push({name,shape,size:numbers(size,dimensionsPerShape[shape],.001,500),at:numbers(at,3,-500,500),
      material,color:color && numbers(color,3,0,1),metallic:metallic && numbers(metallic,1,0,1)[0]})
  }
  if (!parts.length) throw Error('请添加模型部件')
  return parts
}

export function serializeParts(parts) {
  return parts.map(({name,shape,size,at,material,color,metallic}) =>
    `${name} = ${shape}(${size},at=(${at}))` +
    (material ? ` | mat("${material}",color=(${color})${metallic == null ? '' : `,metallic=${metallic}`})` : '')
  ).join('\n')
}

const primitive = /^(box|cyl|sphere|cone|pipe|extrude2d|tube|loft|sweep)$/
const modifier = /^(mat|color|move|rot|pivot|group|smooth|flat|unwrap|cut|add|intersect|pattern_linear|array|bevel)$/
const identifier = /^[A-Za-z][A-Za-z0-9_]{0,39}$/
const literal = /^-?(?:\d{1,3}(?:\.\d{1,6})?|\.\d{1,6})$/

// Only pass bounded, literal calls to WASM, never files, macros, references to
// other meshes or arbitrary expressions. The SDK checks each call's signature.
function pipeline(expression, dimensions) {
  let array = false, tools = 0, bevel = false
  const calls = expression.split('|')
  if (calls.length > 14) throw Error('单个部件最多 13 步操作')
  return calls.map((call,index)=>{
    const match = /^([a-z0-9_]+)\((.*)\)$/.exec(call.trim())
    if (!match || !(index ? modifier : primitive).test(match[1])) throw Error('不支持的建模操作')
    const [,op,body] = match
    const boolean = /^(cut|add|intersect)$/.test(op)
    if (boolean && (++tools>6 || array || bevel)) throw Error('单件最多 6 次布尔操作，需在阵列和倒角之前完成')
    let nested = 0, count = 0, args = ''
    const brackets = []
    const token = /\s+|"[A-Za-z][\w/]{0,79}"|[A-Za-z]\w*|-?(?:\d+(?:\.\d+)?|\.\d+)|[=,()[\]]/gy
    for (let pos=0; pos<body.length;) {
      const item = token.exec(body)
      if (!item || ++count>400) throw Error('参数格式错误或过长')
      pos = token.lastIndex
      let value = item[0]
      if (!value.trim()) continue
      if (value==='(' || value==='[') {
        if (brackets.push(value==='('?')':']')>5) throw Error('参数嵌套过深')
        if (/[a-z0-9_]$/i.test(args) && !(boolean && args.match(/^(box|cyl|sphere)$/) && ++nested===1)) {
          throw Error('只允许使用基础几何体作为布尔工具')
        }
      }
      if (value===')' || value===']') {
        if (brackets.pop()!==value) throw Error('括号不匹配')
      }
      if (dimensions.has(value) && !/^[=(]/.test(body.slice(pos).trimStart())) value=dimensions.get(value)
      if (/^[\w".-]/.test(value) && /[\w".)\]]$/.test(args)) throw Error('参数之间需要逗号')
      if (/^[-.\d]/.test(value) && (!literal.test(value) || Math.abs(+value)>500)) throw Error('参数超出范围')
      args += value
    }
    if (brackets.length || (boolean && nested!==1) || (!boolean && /(?:^|,)at=\[/.test(args)) ||
        (boolean && (args.match(/\(/g)?.length>13 || /\([^)]*at=\[/.test(args)))) throw Error('请检查部件参数和布尔工具')
    if (Object.hasOwn(dimensionsPerShape,op)) {
      const size = args.split(',').slice(0,dimensionsPerShape[op])
      if (size.some(v=>literal.test(v) && +v<.001)) throw Error('基础几何体尺寸不能小于 0.001 米')
    }
    if (op==='mat') {
      const factors = [...args.matchAll(/(?:^|,)(?:metallic|alpha|roughness|transmission)=([^,]+)/g)].map(m=>m[1])
      const rgb = args.match(/(?:^|,)color=\(([^)]+)\)/)?.[1].split(',') || []
      if ([...factors,...rgb].some(v=>!literal.test(v) || +v<0 || +v>1)) throw Error('颜色和材质系数应在 0 到 1 之间')
    }
    if (/^(pattern_linear|array)$/.test(op)) {
      if (!/^(?:[1-9]|[12]\d|3[0-2]),\(/.test(args) || array) throw Error('仅支持一次 1 至 32 件的线性阵列')
      array = true
    }
    if (op==='bevel' && (bevel || array || !/^(?:vertical|horizontal|all|top_rim|bottom_rim),[\d.]+(?:,[1-4])?$/.test(args))) {
      throw Error('请使用边选择器、宽度及 1 至 4 段倒角')
    }
    if (op==='bevel') bevel = true
    return `${op}(${args})`
  }).join(' | ')
}

function simulationTag(name,comment,code) {
  const defaults = {label:name.replace(/_?\d+$/,''),body:'static'}
  if (!/^sim\b/.test(comment || '')) return defaults
  const [,label,body,...args] = comment.split(/\s+/)
  if (!label || !identifier.test(label) || !['static','dynamic','visual'].includes(body)) {
    throw Error('仿真标注应为 # sim 类别 static、visual 或 dynamic 质量(kg)')
  }
  const info = {label,body}
  function numeric(min,max) {
    const v = args.shift()
    if (!literal.test(v) || +v<min || +v>max) throw Error('仿真参数缺失或超出范围')
    return +v
  }
  if (body==='dynamic') {
    info.mass = numeric(.000001,999)
    if (['hinge','slide'].includes(args[0])) {
      const [type,axis] = args.splice(0,2)
      const limit = type==='hinge' ? 360 : 500
      const lower = numeric(-limit,0), upper = numeric(0,limit)
      if (!['X','Y','Z'].includes(axis) || lower===upper || !code.includes(' | pivot(')) {
        throw Error('关节需要指定 pivot、轴 X/Y/Z 及包含零的有效行程')
      }
      info.joint = {type,axis,lower,upper}
    }
  }
  if (body!=='visual' && args[0]==='friction') {
    args.shift()
    const stat = numeric(0,10)
    info.friction = {static:stat,dynamic:numeric(0,stat)}
  }
  if (args.length) throw Error('多余的仿真参数')
  return info
}

export function parseProgram(source) {
  if (typeof source!=='string' || new TextEncoder().encode(source).length>sourceLimit) throw Error('Sculta 源文件不能超过 64 KiB')
  const lines = [], labels = new Map(), dimensions = new Map()
  for (const [i,raw] of source.split('\n').entries()) {
    const [statement,comment] = raw.split('#',2).map(s=>s.trim())
    if (!statement) continue
    try {
      const at = statement.indexOf('=')
      const name = statement.slice(0,at).trim(), value = statement.slice(at+1).trim()
      if (at<1 || !identifier.test(name) || dimensions.has(name) || labels.has(name)) throw Error('请使用唯一的英文部件名或尺寸名')
      if (literal.test(value)) {
        if (dimensions.size>=128 || Math.abs(+value)>500) throw Error('尺寸数量或数值超出范围')
        dimensions.set(name,value)
        continue
      }
      if (lines.length>=partLimit) throw Error(`最多 ${partLimit} 个部件`)
      const code = pipeline(value,dimensions)
      labels.set(name,simulationTag(name,comment,code))
      lines.push(`${name} = ${code}`)
    } catch (e) { throw Error(`第 ${i+1} 行 ${e.message}`) }
  }
  if (!lines.length) throw Error('请添加模型部件')
  return {code:lines.join('\n'),labels}
}

export function compileScene(engine, source, preview = false) {
  const {code,labels} = parseProgram(source)
  const session = engine.createSession()
  try {
    const result = session.eval(code, {strict:true, unit:'m'})
    if (!result.ok) throw Error('Sculta 无法生成模型，请检查部件名称和尺寸')
    const parts = Object.values(result.parts)
    if (parts.length!==labels.size || parts.reduce((n,p)=>n+p.tris,0)>500000 ||
        parts.some(p=>[...p.bbox_min,...p.bbox_max].some(n=>!Number.isFinite(n) || Math.abs(n)>1000))) {
      throw Error('模型超出场景范围或网格预算')
    }
    const glb = session.exportSceneBytes()
    const png = preview ? session.exportScenePngBytes(960, 'quad') : null
    return {glb,png,labels}
  } finally { session.free() }
}
