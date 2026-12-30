import { campusSolid } from './print-campus-solid.js'

self.onmessage=async ({data:{points,colors,dims,mm}})=>{
  try {
    const count=points.length/3, index=new Uint32Array(count)
    const color=new Uint8Array(points.length)
    for (let i=0;i<count;i++) {
      index[i]=i
      const rgb=colors?.[Math.floor(i/3)] ?? 0xffffff
      color[3*i]=rgb>>>16
      color[3*i+1]=rgb>>>8
      color[3*i+2]=rgb
    }
    const mesh=await campusSolid({
      surfaces:[{position:points,index,color,offset:[0,0,0]}],
      min:[0,0,0],max:dims,targetMm:mm,indoor:true,
    })
    const out=new Float32Array(mesh.index.length*3)
    const tint=colors ? new Uint32Array(mesh.index.length/3) : null
    for (let i=0;i<mesh.index.length;i++) {
      const j=mesh.index[i]*3
      out[3*i]=mesh.position[j]
      out[3*i+1]=mesh.position[j+1]
      out[3*i+2]=mesh.position[j+2]
      if (tint && i%3===0) tint[i/3]=(mesh.color[j]<<16)|(mesh.color[j+1]<<8)|mesh.color[j+2]
    }
    self.postMessage({points:out,colors:tint,dims},[out.buffer,...(tint?[tint.buffer]:[])])
  } catch (error) { self.postMessage({error:error.message}) }
}
