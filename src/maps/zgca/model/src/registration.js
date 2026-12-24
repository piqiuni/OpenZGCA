// Approved overview fit, in campus XZ metres. Always apply to original coordinates.
export const offsets={
 c2:[2.243,1.405],c3:[.838,3.649],c5:[1.892,1.966],d2:[-.068,-2.386],
 d3:[-.382,-3.754],d4:[2.102,2.879],d6:[-1.227,-1.159],d8:[1.092,-3.612],
 'mall-west':[-.179,3.402],'north-b':[-2.716,2.239],'se-3':[.705,3.068],'se-7':[-4.603,1.057]
}
export function registered(id,p){
 const delta=offsets[id]
 return delta?p.map((v,i)=>+(v+delta[i]).toFixed(5)):p
}
export function registerSpace(s){
 const id=s.id.split('-f')[0]
 if(!Object.hasOwn(offsets,id)||s.edition>1||s.registered)return s
 return {...s,registered:true,center:s.center&&registered(id,s.center),polygon:s.polygon?.map(p=>registered(id,p))}
}
