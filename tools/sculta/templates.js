// Anonymous reference geometry only. These programs are also the editable
// work.sculta files in the three offline kits.
const wood = 'mat("oak",color=(0.83,0.65,0.44),roughness=0.65)'
const frame = 'mat("steel",color=(0.22,0.29,0.33),metallic=0.65,roughness=0.36)'
const fabric = 'mat("fabric",color=(0.14,0.46,0.48),roughness=0.9)'
const trim = 'mat("trim",color=(0.92,0.91,0.86),roughness=0.65)'

function desk(offsets) {
  const parts = ['width = 1.4','depth = 0.75','height = 0.72']
  for (const [i,x] of offsets.entries()) {
    const item = (name,shape,finish,label='desk')=>{
      parts.push(`${name}_${i+1} = ${shape} | move(${x},0,0) | ${finish} | group("station${i+1}/${label}") # sim ${label} static`)
    }
    item('desktop','box(width,depth,0.04,at=(0,0,0.74)) | unwrap()',wood)
    item('frame','box(0.045,0.68,height,at=(-0.65,0,0.36)) | pattern_linear(2,(1.3,0,0))',frame)
    item('divider','box(width,0.04,0.42,at=(0,0.355,0.97))',fabric,'partition')
    item('cabinet','box(0.38,0.55,0.64,at=(0.41,0.05,0.32))',trim,'cabinet')
    item('drawers','box(0.36,0.015,0.18,at=(0.41,-0.233,0.12)) | pattern_linear(3,(0,0,0.2))',wood,'cabinet')
    item('stand','box(0.06,0.06,0.26,at=(0,0.21,0.89))',frame,'monitor')
    item('display','box(0.6,0.045,0.36,at=(0,0.15,1.08))',frame,'monitor')
    item('screen','box(0.57,0.005,0.325,at=(0,0.125,1.08))','mat("screen",color=(0.16,0.29,0.4),roughness=0.22)','monitor')
    item('seat','box(0.49,0.48,0.07,at=(0,-0.63,0.445))',fabric,'chair')
    item('back','box(0.48,0.055,0.5,at=(0,-0.87,0.715))',fabric,'chair')
    item('stem','cyl(0.035,0.38,at=(0,-0.63,0.22))',frame,'chair')
    item('base','cyl(0.24,0.03,at=(0,-0.63,0.015))',frame,'chair')
  }
  return parts.join('\n')+'\n'
}

const dorm = `# C3 reference cutaway. Mass, friction and limits are examples, not measurements.
length = 7.68
width = 3.06
height = 2.74
floor = box(length,width,0.08,at=(0,0,-0.04)) | unwrap() | ${wood} | group("shell") # sim floor static friction 0.65 0.5
wall_back = box(length,0.12,height,at=(0,1.47,1.37)) | ${trim} | group("shell") # sim wall static
entrance = box(0.12,2.94,height,at=(-3.78,-0.06,1.37)) | cut(box(0.4,0.95,2.3),at=(-3.78,-0.75,1.0)) | ${trim} | group("shell") # sim wall static
door = box(0.04,0.9,2.1,at=(-3.78,-0.75,1.07)) | pivot((-3.78,-1.2,0.02)) | ${wood} | group("shell") # sim door dynamic 18 hinge Z -90 0
window_wall = box(0.12,2.94,height,at=(3.78,-0.06,1.37)) | cut(box(0.4,2.1,1.55),at=(3.78,0,1.6)) | ${trim} | group("shell") # sim wall static
glass = box(0.025,2.1,1.55,at=(3.78,0,1.6)) | mat("glass",color=(0.65,0.86,0.91),alpha=0.45,roughness=0.1) | group("shell") # sim window static
mullion = box(0.07,0.04,1.55,at=(3.78,0,1.6)) | ${frame} | group("shell") # sim frame static
wardrobe = box(1.5,0.58,2.18,at=(-2.76,1.12,1.09)) | ${wood} | group("storage") # sim cabinet static
handle = cyl(0.012,0.25,at=(-2.81,0.81,1)) | pattern_linear(2,(0.1,0,0)) | ${frame} | group("storage") # sim handle static
bed = box(2.05,1.05,0.32,at=(0.3,0.8,0.16)) | ${wood} | group("sleep") # sim bed static
mattress = box(2,1,0.16,at=(0.3,0.8,0.4)) | ${trim} | group("sleep") # sim mattress static
blanket = box(1.28,1,0.04,at=(0.64,0.8,0.5)) | ${fabric} | group("sleep") # sim blanket visual
pillow = box(0.42,0.7,0.1,at=(-0.42,0.8,0.53)) | ${trim} | group("sleep") # sim pillow static
desk = box(1.3,0.65,0.05,at=(2.76,1.04,0.725)) | ${wood} | group("study") # sim desk static
supports = box(0.05,0.6,0.7,at=(2.17,1.04,0.35)) | pattern_linear(2,(1.18,0,0)) | ${frame} | group("study") # sim desk static
stool = cyl(0.21,0.45,at=(2.76,0.37,0.225)) | ${fabric} | pivot("center") | group("study") # sim stool dynamic 3
`

export const templates = {'desk-single':desk([0]),'desk-row3':desk([-1.4,0,1.4]),'c3-dorm-v1':dorm}
