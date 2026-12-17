import * as T from 'three'

// Small articulated figure, facing local -Z. Reuse geometries across the limbs.
export function createWalker(scene) {
  const root = new T.Group()
  root.name = 'Visitor'
  scene.add(root)
  const round = new T.SphereGeometry(1,14,10)
  const capsule = new T.CapsuleGeometry(.5,1,4,10)
  const material = color => new T.MeshLambertMaterial({color})
  const jacket = material(0x228d87), pants = material(0x263953), hair = material(0x302a31)
  const skin = material(0xe4aa83), white = material(0xf2f1e9), pack = material(0xe3a34a)
  function part(parent,mat,x,y,z,w,h,d,geo=round) {
    const obj = new T.Mesh(geo,mat)
    obj.position.set(x,y,z)
    obj.scale.set(w,h,d)
    parent.add(obj)
    return obj
  }
  const torso = part(root,jacket,0,1.103,0,.42,.338,.298,capsule)
  const waist = part(root,pants,0,.853,0,.187,.11,.132)
  const head = new T.Group()
  root.add(head)
  part(head,white,0,1.402,0,.155,.048,.14)
  part(head,skin,0,1.547,-.01,.14,.164,.14)
  part(head,hair,0,1.618,.013,.149,.124,.15)
  part(head,hair,0,1.56,.077,.139,.118,.098)
  part(root,pack,0,1.15,.147,.297,.21,.16,capsule)
  part(root,pants,0,1.09,.212,.12,.074,.025)
  const limbs = [-1,1].map(side => {
    const arm = new T.Group(), leg = new T.Group()
    arm.position.set(side*.216,1.303,0)
    leg.position.set(side*.096,.852,0)
    root.add(arm,leg)
    part(head,hair,side*.052,1.54,-.14,.011,.016,.009)
    part(head,skin,side*.137,1.535,0,.022,.035,.025)
    part(arm,jacket,0,-.213,0,.14,.29,.145,capsule)
    part(arm,skin,0,-.54,-.012,.055,.083,.061)
    const knee = new T.Group()
    knee.position.y = -.385
    leg.add(knee)
    part(leg,pants,0,-.18,0,.174,.258,.18,capsule)
    part(knee,pants,0,-.164,0,.16,.237,.16,capsule)
    part(knee,white,0,-.388,-.046,.09,.075,.15)
    return {arm,leg,knee,side}
  })
  const grip = new T.Group()
  grip.position.set(0,-.54,-.012)
  limbs[1].arm.add(grip)
  return {root,head,grip,pose(phase,walking,jump,reach,first,seated,pitch,aspect,lying,clearance,crouch,prone) {
    head.visible = !first
    const standing = first && !seated && !lying
    const down = T.MathUtils.smoothstep(-pitch,.55,1.48)
    torso.position.z = first && !lying ? .105*down : 0
    torso.rotation.x = first && !lying ? .19*down : 0
    waist.position.z = first && !lying ? .026*down : 0
    for (const {arm,leg,knee,side} of limbs) {
      const swing = walking ? Math.sin(phase)*side*.48 : 0
      leg.rotation.x = seated*Math.PI/2+crouch*1.06+(jump ? side*.35 : swing*(1-.8*prone))+(standing ? .17*(1-prone) : 0)
      knee.rotation.x = -seated*Math.PI/2-crouch*2.12
      arm.position.x = side*(first && !lying ? T.MathUtils.lerp(Math.min(.194,aspect*.22),.207,down) : .216)
      arm.rotation.x = lying ? .09 : first ? 1.62 + Math.min(0,pitch+.13)*.94 - swing*.15 + (side===1 ? reach*.31 : 0)
        : side === 1 && reach ? 1.48*reach : seated ? 1.09 : jump ? .65 : -swing*.82
      arm.rotation.z = side*(first ? 0 : jump ? .07 : .045)
      if (standing) {
        const reachSpace = clearance(side)
        arm.position.x *= .63+.37*reachSpace
        arm.rotation.x *= .22+.78*reachSpace
      }
      arm.rotation.x = T.MathUtils.lerp(arm.rotation.x,2.98+swing*.18,prone)
      if (side === 1 && grip.children.length) {
        arm.rotation.x = first ? 1.8 + Math.min(0,pitch+.13)*.94 : 1.16
        grip.quaternion.copy(arm.quaternion).invert()
      }
    }
  }}
}
