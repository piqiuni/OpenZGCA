import * as T from 'three'
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js'

const canvas=document.querySelector('canvas')
const renderer=new T.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true})
renderer.setSize(1674,3046,false)
renderer.setClearColor(0x242b32)
const scene=new T.Scene()
const camera=new T.OrthographicCamera(-418.5,418.5,761.5,-761.5,.1,6000)
const controls=new OrbitControls(camera,canvas)
controls.maxPolarAngle=1.38
controls.minZoom=.6
controls.maxZoom=25
for(const {name,triangles,height,color,walls} of window.mesh){
  const h=height*.6353, vertices=[]
  const point=([x,z],y)=>vertices.push(x-418.5,y,z-761.5)
  for(const tri of triangles)for(const p of tri)point(p,h)
  if(name!=='skyway')for(const ring of walls)for(let i=1;i<ring.length;i++){
    const a=ring[i-1],b=ring[i]
    point(a,0);point(a,h);point(b,h);point(a,0);point(b,h);point(b,0)
  }
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  geometry.computeVertexNormals()
  const mesh=new T.Mesh(geometry,new T.MeshLambertMaterial({color,side:T.DoubleSide}))
  mesh.name=name
  scene.add(mesh)
}
scene.add(new T.AmbientLight(0xffffff,1.65))
const light=new T.DirectionalLight(0xffffff,2.05)
light.position.set(-3,6,2)
scene.add(light)
const draw=()=>renderer.render(scene,camera)
controls.addEventListener('change',draw)
function reset(){
  controls.target.set(0,0,0)
  camera.position.set(0,2000,.01)
  camera.zoom=1
  camera.updateProjectionMatrix()
  controls.update();draw()
}
document.querySelector('button').onclick=reset
reset()
