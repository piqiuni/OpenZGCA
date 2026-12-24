// Rectangular fit to the four roof corners in the original C-zone image.
export const c8Center=[-56.2328,-84.5528]
export const c8Angle=-.12129514
const width=62.816, depth=30.569
const c=Math.cos(c8Angle),s=Math.sin(c8Angle)
export function c8Point(u,v){
 return [c8Center[0]+u*c-v*s,c8Center[1]+u*s+v*c].map(n=>Number(n.toFixed(5)))
}
export const c8Plan=[
 c8Point(-width/2,-depth/2),c8Point(width/2,-depth/2),
 c8Point(width/2,depth/2),c8Point(-width/2,depth/2)
]
export const c8DoorInset=13.1
export const c8Door=c8Point(width/2-c8DoorInset,depth/2)
