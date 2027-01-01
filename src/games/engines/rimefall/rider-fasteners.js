// Sweep a low-profile strap over a curved boot tongue. The centre
// section stands proud of the shell. The ends drop to the anchor pins.
export function cinch(kit,dye,y,z,r,fall,width,tilt,thickness=.007){
  const rings=10;
  const c=Math.cos(tilt),s=Math.sin(tilt);
  for(let i=0;i<=rings;i++){
    const angle=Math.PI*(i/rings-.5);
    const x=Math.sin(angle),curve=Math.cos(angle);
    const offset=kit.p.length/3;
    for(const side of [-1,1])for(const face of [-1,1]){
      const h=curve*thickness*.5*face+fall*(curve-1);
      kit.point((r+.5*face*thickness)*x,y+h*c+width*.5*side*s,
        z-h*s+width*.5*side*c,dye,face>0?1:.64);
    }
    if(i){
      const j=offset;
      kit.quad(j-3,j-1,j+3,j+1);
      kit.quad(j-2,j-4,j,j+2);
      kit.quad(j-4,j-3,j+1,j);
      kit.quad(j-1,j-2,j+2,j+3);
    }
  }
  return kit;
}
