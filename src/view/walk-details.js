import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

function assembly() {
  const parts = []
  function add(geometry, color, x, y, z, yaw = 0) {
    geometry.rotateY(yaw).translate(x,y,z)
    const tint = new T.Color(color)
    const colors = new Float32Array(geometry.attributes.position.count*3)
    for (let i=0; i<colors.length; i+=3) tint.toArray(colors,i)
    geometry.setAttribute('color',new T.BufferAttribute(colors,3))
    parts.push(geometry)
  }
  function finish() {
    const geometry = mergeGeometries(parts)
    for (const part of parts) part.dispose()
    return geometry
  }
  return {add,finish}
}

// Dimensions in metres. The rims and channels extend below the paving so that
// even at ground level there is no visible gap under the ironwork.
function ironwork(round, compact) {
  const {add,finish} = assembly()
  function bar(x,z,w,d,top,color,yaw) {
    add(new T.BoxGeometry(w,top+.004,d),color,x,(top-.004)/2,z,yaw)
  }
  function disc(x,z,r,top,color,n = compact ? 32 : 64) {
    add(new T.CylinderGeometry(r,r+.001,top+.006,n,1,true),color,x,(top-.006)/2,z)
    add(new T.CircleGeometry(r,n).rotateX(-Math.PI/2),color,x,top,z)
  }
  if (round) {
    disc(0,0,.364,.003,0x35332f)
    disc(0,0,.351,.007,0x767572)
    disc(0,0,.327,.008,0x252524)
    disc(0,0,.319,.009,0x555653)
    for (let i=-5; i<=5; i++) {
      for (let j=-5; j<=5; j++) {
        const r = Math.hypot(i,j)
        if (r < 1.8 || r > 5.3) continue
        const shade = [0x73736f,0x797a76,0x6c6d68][(i*7+j*5+60)%3]
        bar(i*.052,j*.052,.038,.012,.013,shade,(i+j)%2 ? .785 : -.785)
      }
    }
    disc(0,0,.085,.012,0x87867f)
    disc(0,0,.076,.013,0x565754)
    for (const side of [-1,1]) bar(side*.046,0,.012,.049,.014,0x262523)
  } else {
    bar(0,0,.76,.36,.003,0x242525)
    for (const side of [-1,1]) {
      bar(0,side*.166,.76,.028,.011,0x74746f)
      bar(side*.366,0,.028,.304,.011,0x696966)
      for (const z of [-.165,.165]) disc(side*.354,z,.009,.014,0x41403d,6)
    }
    bar(0,0,.704,.022,.007,0x52534f)
    for (let i=-8; i<=8; i++) bar(i*.04,0,.017,.304,.010,0x686a68)
  }
  return finish()
}

const lamps = [-2.94,-.98,.98,2.94]
function entrance(compact) {
  const {add,finish} = assembly()
  function stone(x,y,z,w,h,d,color,bevel = 0) {
    const block = new T.BoxGeometry(w,h,d)
    if (bevel) {
      const p = block.attributes.position
      for (let i=0; i<p.count; i++) {
        if (p.getY(i) <= 0) continue
        p.setX(i,p.getX(i)*(1-2*bevel/w))
        p.setZ(i,p.getZ(i)*(1-2*bevel/d))
      }
      block.computeVertexNormals()
    }
    add(block,color,x,y+h/2,z)
  }
  // site.js: the face ends at z=4.99, with lettering at 5.011. Keep
  // everything within the face except for the projecting cap and plinth.
  stone(0,1.662,4.73,8.454,.019,.543,0x9d988e)
  stone(0,1.681,4.73,8.50,.035,.592,0xe3e0d9)
  stone(0,1.716,4.73,8.50,.014,.592,0xf2f0e9,.013)
  stone(0,.282,4.74,8.63,.036,.664,0x75736e)
  stone(0,.318,4.74,8.63,.042,.665,0xbebbb3,.034)
  for (const side of [-1,1]) {
    stone(4.18*side,.36,4.73,.014,1.302,.528,0xaaa699)
    stone(4.205*side,.36,4.73,.04,1.302,.536,0xe2dfd7)
  }
  // The gap between the planter (6.037) and asphalt (6.29) is 253 mm wide.
  for (let i=-5; i<=5; i++) {
    stone(i*.98,-.004,6.164,.974,.008,.244,i%2 ? 0xaca9a1 : 0xb9b6ae,.002)
  }
  for (const x of lamps) {
    const segments = compact ? 16 : 24
    add(new T.CylinderGeometry(.097,.098,.012,segments),0x3e4143,x,.002,6.164)
    add(new T.CylinderGeometry(.089,.094,.006,segments),0xb0b1ad,x,.011,6.164)
    add(new T.CylinderGeometry(.068,.069,.004,segments),0x333637,x,.016,6.164)
    for (const side of [-1,1]) {
      add(new T.CylinderGeometry(.004,.004,.003,6),0x525457,x+side*.08,.015,6.164)
    }
  }
  // A soldier course between the south kerb and the blue pavement inlay.
  for (let i=-12; i<12; i++) {
    stone(i+.5,-.004,14.56,.993,.01,.263,i%3 ? 0xadaaa4 : 0xa19f9a,.003)
  }
  return finish()
}

function curledLeaf() {
  const geometry = new T.BufferGeometry()
  // A shallow fold along the midrib and a curled tip pick up grazing light.
  geometry.setAttribute('position',new T.Float32BufferAttribute([
    0,.001,-.055, -.018,.005,-.012, 0,.002,-.012, .015,.008,-.012,
    -.014,.003,.019, .002,.001,.019, .017,.003,.019, .005,.008,.043,
  ],3))
  geometry.setIndex([0,1,2, 0,2,3, 1,4,2, 2,4,5, 2,5,3, 3,5,6, 4,7,5, 5,7,6])
  geometry.computeVertexNormals()
  return geometry
}

export function createWalkDetails({ terrain, camera, compact }) {
  const root = new T.Group()
  root.name = 'Walk streetscape'
  const iron = new T.MeshStandardMaterial({vertexColors:true,roughness:.62,metalness:.54})
  const stone = new T.MeshStandardMaterial({vertexColors:true,roughness:.76})
  const lens = new T.MeshStandardMaterial({color:0x9b9c94,metalness:.22,roughness:.19,emissive:0xffcc87})
  const foliage = new T.MeshStandardMaterial({roughness:.94})
  const transform = new T.Object3D()
  const tint = new T.Color()
  function batch(geometry,material,placements) {
    const mesh = new T.InstancedMesh(geometry,material,placements.length)
    placements.forEach(([x,y,z,yaw = 0,size = 1,color],i) => {
      transform.position.set(x,y,z)
      transform.rotation.y = yaw
      transform.scale.setScalar(size)
      transform.updateMatrix()
      mesh.setMatrixAt(i,transform.matrix)
      if (color !== undefined) mesh.setColorAt(i,tint.setHex(color))
    })
    mesh.computeBoundingSphere()
    mesh.receiveShadow = true
    root.add(mesh)
  }
  // These are the rendered slab heights in site.js and approach.js. The
  // navigation floor omits the thin road surface and is unsuitable for decals.
  batch(ironwork(true,compact),iron,[
    [9.25,0,19.6,.24], [-7.45,.018,8.14,-.18], [3.7,.018,11.95,.4],
  ])
  batch(ironwork(false,compact),iron,[
    [-8.5,.018,13.84], [8.5,.018,13.84], [-4.26,.018,6.56], [4.26,.018,6.56],
  ])
  batch(entrance(compact),stone,[[0,0,0]])
  batch(new T.CircleGeometry(.057,compact ? 16 : 24).rotateX(-Math.PI/2),lens,
    lamps.map(x=>[x,.019,6.164]))

  const leaves = []
  let seed = 719
  const rand = () => (seed = seed*16807%2147483647) / 2147483647
  function scatter(x,y,z,w,d,n) {
    const colors = [0xa48b48,0xc09952,0x8c7639,0x9a693e,0x766e3d]
    for (let i=0; i<(compact ? Math.ceil(n*.55) : n); i++) {
      leaves.push([x+(rand()-.5)*w,y,z+(rand()-.5)*d,rand()*Math.PI*2,
        .66+rand()*.55,colors[Math.floor(rand()*colors.length)]])
    }
  }
  for (const side of [-1,1]) {
    scatter(side*4.2,0,6.16,1.95,.12,9)
    scatter(side*5.76,0,1.4,.49,7.3,20)
    scatter(side*8.4,.018,14.06,3,.10,9)
    scatter(side*6,0,15.65,4.6,.78,7)
  }
  // Granite apron beside the two existing tree grilles at the tea house.
  scatter(72.13,.029,31.87,.62,1.6,15)
  scatter(80.93,.029,34.15,.58,1.9,19)
  batch(curledLeaf(),foliage,leaves)
  terrain.scene.add(root)
  function update() {
    const {x,y,z} = camera.position
    const gate = x*x + (z-10)**2 < (compact ? 30 : 43)**2
    const tea = (x-76)**2 + (z-33)**2 < (compact ? 25 : 34)**2
    root.visible = (gate || tea) && Math.abs(y) < 16
    if (!root.visible) return
    const {season,time} = terrain.getLighting()
    for (const mesh of root.children) mesh.visible = mesh.material === foliage ? season !== 2 : gate
    lens.emissiveIntensity = time === 2 ? 3.2 : time === 1 ? .68 : 0
    foliage.color.setHex(season === 1 ? 0xffd8a9 : 0xc8dbad)
  }
  update()
  return {
    update,
    dispose() {
      root.removeFromParent()
      for (const mesh of root.children) {
        mesh.geometry.dispose()
        mesh.dispose()
      }
      iron.dispose()
      stone.dispose()
      lens.dispose()
      foliage.dispose()
    },
  }
}
