import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

// Read the beauty pass depth directly. No second traversal of the campus, and
// no separate normal buffer: choose the smaller derivative across silhouettes.
export function createWalkContact(renderer,camera) {
  const gl = renderer.getContext()
  const reversed = renderer.capabilities.reversedDepthBuffer
  if (!renderer.extensions.has('EXT_color_buffer_float') ||
      !gl.getInternalformatParameter(gl.RENDERBUFFER,gl.RGBA16F,gl.SAMPLES)?.includes(2)) return null
  const size = new T.Vector2()
  const target = new T.WebGLRenderTarget(1,1,{
    type:T.HalfFloatType,samples:2,
    depthTexture:new T.DepthTexture(1,1,reversed ? T.FloatType : T.UnsignedIntType),
  })
  const material = new T.ShaderMaterial({
    depthTest:false,depthWrite:false,
    uniforms:{
      image:{value:target.texture},depthMap:{value:target.depthTexture},resolution:{value:size},
      lens:{value:new T.Vector2()},range:{value:new T.Vector2()},
    },
    vertexShader:`varying vec2 coord;
      void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`
      varying vec2 coord;
      uniform sampler2D image,depthMap;
      uniform vec2 resolution,lens,range;
      vec3 point(vec2 uv){
        float z=textureLod(depthMap,uv,0.).r;
        float d=${reversed ? 'range.x*range.y/(range.x+z*(range.y-range.x))' : 'exp2(z*log2(range.y+1.))-1.'};
        return vec3((uv*2.-1.)/lens,-1.)*d;
      }
      float contact(){
        vec3 p=point(coord);
        if(-p.z>90. || -p.z<.08) return 1.;
        vec2 px=1./resolution;
        vec3 l=p-point(coord-vec2(px.x,0.)), r=point(coord+vec2(px.x,0.))-p;
        vec3 b=p-point(coord-vec2(0.,px.y)), t=point(coord+vec2(0.,px.y))-p;
        vec3 n=normalize(cross(abs(l.z)<abs(r.z)?l:r,abs(b.z)<abs(t.z)?b:t));
        float radius=min(58.,.48*resolution.y*lens.y/-p.z);
        float occlusion=0.;
        vec2 dir=vec2(.966,.259);
        for(int i=0;i<12;i++){
          float x=(float(i)+.5)/12.;
          vec2 delta=round(dir*(1.5+radius*x*x))*px;
          vec3 v=point(coord+delta)-p;
          float len=length(v);
          float cosine=(dot(v,n)-.002)/max(.0001,len);
          occlusion+=max(0.,cosine-.075)*(1.-smoothstep(.12,1.18,len));
          dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
        }
        return 1.-min(.59,occlusion*.216)*(1.-smoothstep(48.,90.,-p.z));
      }
      void main(){
        vec3 c=texture2D(image,coord).rgb;
        c*=contact();
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const quad = new FullScreenQuad(material)
  return {
    render(scene) {
      renderer.getDrawingBufferSize(size)
      if (size.x*size.y>3500000) return renderer.render(scene,camera)
      target.setSize(size.x,size.y)
      const matrix=camera.projectionMatrix.elements
      material.uniforms.lens.value.set(matrix[0],matrix[5])
      material.uniforms.range.value.set(camera.near,camera.far)
      const previous=renderer.getRenderTarget()
      try {
        renderer.setRenderTarget(target)
        renderer.render(scene,camera)
      } finally {
        renderer.setRenderTarget(previous)
      }
      quad.render(renderer)
    },
    dispose() { target.dispose(); material.dispose(); quad.dispose() },
  }
}
