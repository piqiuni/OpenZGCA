// Independent integer hash and seeded streams keep simulation and scenery reproducible.
export function hash(ix,iy) {
  let n=Math.imul(ix,1597334677)^Math.imul(iy,3812015801);
  n=Math.imul(n^(n>>>16),2246822519);
  n=Math.imul(n^(n>>>13),3266489917);
  return ((n^(n>>>16))>>>0)*(2/4294967296)-1;
}
export function noise(x,y) {
  const i=Math.floor(x),j=Math.floor(y);
  let u=x-i,v=y-j;
  u=u*u*(3-2*u);v=v*v*(3-2*v);
  return (hash(i,j)*(1-u)+hash(i+1,j)*u)*(1-v)+(hash(i,j+1)*(1-u)+hash(i+1,j+1)*u)*v;
}
export function stream(seed=2112) {
  const next=()=>{seed=(Math.imul(1664525,seed)+1013904223)|0; return (seed>>>0)/4294967296;};
  next.copy=()=>stream(seed);
  return next;
}
