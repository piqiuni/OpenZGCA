import { WebIO } from '@gltf-transform/core'
import { strToU8, zipSync } from 'three/addons/libs/fflate.module.js'
import { Matrix4, Quaternion } from 'three'

// This writer only receives validated GLBs produced by compileScene. Raw uploads
// may contain textures, external references or other unsupported scene features.
function number(value) {
  if (!Number.isFinite(value)) throw Error('仿真场景含无效数值')
  return String(+value.toPrecision(9))
}

const vector = values=>`(${values.map(number).join(', ')})`
const id = name=>name.replace(/[^A-Za-z0-9_]/g,'_')
const apiSchemas = names=>names.length ? ` (prepend apiSchemas = ${JSON.stringify(names)})` : ''

function attribute(accessor,uv=false) {
  const row = [], values = []
  for (let i=0; i<accessor.getCount(); i++) {
    accessor.getElement(i,row)
    if (uv) row[1] = 1-row[1]
    values.push(vector(row))
  }
  return `[${values.join(', ')}]`
}

function shader(material,index) {
  const [r,g,b,a] = material.getBaseColorFactor()
  const ext = material.getExtras()
  const emission = material.getEmissiveFactor().map(v=>v*ext.strength)
  return `def Material "M${index}" {
    token outputs:surface.connect = </World/Looks/M${index}/Surface.outputs:surface>
    def Shader "Surface" {
      uniform token info:id = "UsdPreviewSurface"
      color3f inputs:diffuseColor = ${vector([r,g,b])}
      color3f inputs:emissiveColor = ${vector(emission)}
      float inputs:opacity = ${number(a*(1-ext.transmission))}
      float inputs:ior = ${number(ext.ior)}
      float inputs:roughness = ${number(material.getRoughnessFactor())}
      float inputs:metallic = ${number(material.getMetallicFactor())}
      token outputs:surface
    }
  }`
}

function geometry(primitive, index, materials, body, contact) {
  const material = primitive.getMaterial(), pos = primitive.getAttribute('POSITION')
  const uv = primitive.getAttribute('TEXCOORD_0'), normals = primitive.getAttribute('NORMAL')
  const indices = primitive.getIndices().getArray()
  const apis = [], props = []
  if (material || contact) apis.push('MaterialBindingAPI')
  if (contact) props.push(`rel material:binding:physics = </World/Looks/${contact}>`)
  if (material) {
    props.push(`rel material:binding = </World/Looks/M${materials.indexOf(material)}>`,
      `uniform bool doubleSided = ${material.getDoubleSided()}`)
  }
  if (body!=='visual') {
    apis.push('PhysicsCollisionAPI','PhysicsMeshCollisionAPI')
    props.push('bool physics:collisionEnabled = true',
      `uniform token physics:approximation = "${body==='dynamic'?'convexHull':'none'}"`)
  }
  if (uv) props.push(`texCoord2f[] primvars:st = ${attribute(uv,true)} (interpolation = "vertex")`)
  if (normals) props.push(`normal3f[] normals = ${attribute(normals)} (interpolation = "vertex")`)
  return `def Mesh "Shape_${index}"${apiSchemas(apis)} {
    uniform token subdivisionScheme = "none"
    point3f[] points = ${attribute(pos)}
    int[] faceVertexCounts = [${new Array(indices.length/3).fill(3).join(',')}]
    int[] faceVertexIndices = [${indices.join(',')}]
    ${props.join('\n    ')}
  }`
}

function jointPrim(key,node,path,joint) {
  // Anchor the local pivot to the world. The axes supplied by the agent are
  // Z-up world axes, including on rotated or deduplicated glTF meshes.
  const world = new Matrix4().makeRotationX(Math.PI/2).multiply(new Matrix4().fromArray(node.getWorldMatrix()))
  const rotation = new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(world)).invert()
  const schema = joint.type==='hinge' ? 'PhysicsRevoluteJoint' : 'PhysicsPrismaticJoint'
  return `def ${schema} "Joint_${key}" {
    rel physics:body1 = <${path}>
    uniform token physics:axis = "${joint.axis}"
    point3f physics:localPos0 = ${vector(world.elements.slice(12,15))}
    point3f physics:localPos1 = (0, 0, 0)
    quatf physics:localRot0 = (1, 0, 0, 0)
    quatf physics:localRot1 = ${vector([rotation.w,rotation.x,rotation.y,rotation.z])}
    float physics:lowerLimit = ${number(joint.lower)}
    float physics:upperLimit = ${number(joint.upper)}
  }`
}

export async function simulationFiles(glb,labels) {
  const io = new WebIO()
  const data = await io.binaryToJSON(glb)
  // Keep optical parameters when projecting Sculta's material extensions onto
  // USD Preview Surface, whose opacity can only approximate transmission.
  for (const m of data.json.materials || []) {
    const ext = m.extensions
    m.extras = {ior:ext?.KHR_materials_ior?.ior ?? 1.5,
      transmission:ext?.KHR_materials_transmission?.transmissionFactor ?? 0,
      strength:ext?.KHR_materials_emissive_strength?.emissiveStrength ?? 1}
  }
  const root = (await io.readJSON(data)).getRoot()
  const materials = root.listMaterials(), semantics = [], physics = []
  const nodes = root.listNodes(), contacts = [], joints = []
  let budget = 0
  function visit(node,parent) {
    const name = node.getName(), key = `N${nodes.indexOf(node)}_${id(name)}`
    const path = `${parent}/${key}`, mesh = node.getMesh()
    const matrix = node.getMatrix()
    const rows = [0,4,8,12].map(i=>vector(matrix.slice(i,i+4)))
    const schemas = [], props = []
    if (mesh) {
      const info = labels.get(name)
      if (!info) throw Error('仿真部件与源文件不匹配')
      const {label,body,mass,friction,joint} = info
      semantics.push({name,path,label})
      physics.push({path,body,mass,friction,joint,collision:{static:'mesh',dynamic:'convexHull',visual:'none'}[body]})
      const contact = friction && `Contact_${key}`
      if (contact) contacts.push(`def Material "${contact}" (prepend apiSchemas = ["PhysicsMaterialAPI"]) {
        float physics:staticFriction = ${number(friction.static)}
        float physics:dynamicFriction = ${number(friction.dynamic)}
      }`)
      if (joint) joints.push(jointPrim(key,node,path,joint))
      schemas.push('SemanticsLabelsAPI:class')
      props.push(`token[] semantics:labels:class = ["${label}"]`)
      if (body==='dynamic') {
        schemas.push('PhysicsRigidBodyAPI','PhysicsMassAPI')
        props.push('bool physics:rigidBodyEnabled = true',`float physics:mass = ${number(mass)}`)
      }
      for (const [i,primitive] of mesh.listPrimitives().entries()) {
        budget += primitive.getAttribute('POSITION').getCount()
        if (budget>250000) throw Error('仿真导出超过 25 万顶点，请拆分场景')
        props.push(geometry(primitive,i,materials,body,contact))
      }
    }
    return `def Xform "${key}"${apiSchemas(schemas)} {
      matrix4d xformOp:transform = (${rows.join(', ')})
      uniform token[] xformOpOrder = ["xformOp:transform"]
      ${props.join('\n      ')}
      ${node.listChildren().map(child=>visit(child,path)).join('\n')}
    }`
  }
  const scene = root.listScenes()[0].listChildren().map(n=>visit(n,'/World/Model')).join('\n')
  const usd = `#usda 1.0
(
  defaultPrim = "World"
  metersPerUnit = 1
  kilogramsPerUnit = 1
  upAxis = "Z"
)
def Xform "World" {
  def Scope "Looks" {
    ${materials.map(shader).join('\n')}
    ${contacts.join('\n')}
  }
  def Xform "Model" {
    float xformOp:rotateX = 90
    uniform token[] xformOpOrder = ["xformOp:rotateX"]
    ${scene}
  }
  ${joints.join('\n')}
}
`
  const json = data=>strToU8(JSON.stringify(data,null,2)+'\n')
  return {'scene.usda':strToU8(usd),'semantics.json':json(semantics),
    'physics.json':json({upAxis:'Z',metersPerUnit:1,kilogramsPerUnit:1,parts:physics})}
}

export function simulationZip(files) {
  return zipSync(files,{level:4,mtime:new Date(2026,0,1)})
}
