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
export const c8Size=[width,depth]
// Open 4F casement window portals (south, east, west) for outdoor-to-indoor FPV flight.
export const c8OpenWindows=[
 {id:'south',point:c8Point(0,depth/2),normal:[-s,c],y:15.75,w:6.2,h:3.5},
 {id:'east',point:c8Point(width/2,0),normal:[c,s],y:15.75,w:4.8,h:3.5},
 {id:'west',point:c8Point(-width/2,0),normal:[-c,-s],y:15.75,w:4.8,h:3.5},
]
