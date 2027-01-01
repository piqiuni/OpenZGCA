// Display-space air colour and extinction per metre, shared by the snow,
// cliff geometry, trees, moving snow and finish. Recover a little contrast
// for the broadcast camera looking through over two kilometres of storm.
export function setAir(air,weather,camera){
  if(weather==='storm')air.set(.815,.853,.888,camera.fov<5?.000387:.000663);
  else if(weather==='dawn')air.set(.832,.814,.839,.000203);
  else air.set(.646,.772,.909,.000203);
}
export const airShader=`
  uniform vec4 mountainAir;
  vec3 throughAir(vec3 colour,float d){
    float visibility=exp(-pow(d*mountainAir.w,1.25));
    return mix(mountainAir.rgb,colour,visibility);
  }
`;
