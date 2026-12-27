import * as T from 'three'
import { makeScene } from './scene'

const vertexShader = `
  varying vec2 vUv;
  void main() {
    vUv=uv;
    gl_Position=vec4(position.xy,0.,1.);
  }
`

const grade = `
  varying vec2 vUv;
  uniform sampler2D picture, depth;
  uniform float focus,aperture;
  float hash(vec2 p) {
    return fract(52.982 * fract(.06711056*p.x + .00583715*p.y));
  }
  float coc(vec2 uv){
    float z = texture2D(depth,uv).r;
    float metres = .072/(4.0-z*3.982);
    return clamp(aperture * (1.-focus/metres)/focus,-.016,.016);
  }
  void main(){
    vec3 c = texture2D(picture,vUv).rgb;
    #ifdef PREVIEW
      float blur = coc(vUv);
      float w = 1.;
      float a = hash(gl_FragCoord.xy)*6.2832;
      for(int i=0;i<18;i++){
        a+=2.399963;
        float r = sqrt((float(i)+.5)/18.);
        vec2 p = vUv+vec2(cos(a)*.5625,sin(a))*abs(blur)*r;
        float b = coc(p);
        float k = smoothstep(r*.52,r,abs(b)/(abs(blur)+.000001));
        if(blur<0.) k=1.;
        c += texture2D(picture,p).rgb*k;
        w += k;
      }
      c/=w;
    #endif
    vec2 ndc = vUv*2.-1.;
    c *= 1.04-.17*dot(ndc,ndc);
    c *= vec3(1.04,1.007,.978);
    c = max(c-.003,0.);
    gl_FragColor = vec4(c,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    float grain = hash(gl_FragCoord.xy+42.)-.5;
    gl_FragColor.rgb += grain*.011;
  }
`

function pass(mat: T.ShaderMaterial) {
  const mesh = new T.Mesh(new T.PlaneGeometry(2,2),mat)
  mesh.frustumCulled = false
  return mesh
}

export async function makeFilm(canvas: HTMLCanvasElement, high: boolean) {
  const renderer = new T.WebGLRenderer({canvas, antialias:false, preserveDrawingBuffer:high, powerPreference:'high-performance'})
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.04
  const world = await makeScene(renderer,high)
  const {scene, camera, sun} = world
  const quadCamera = new T.OrthographicCamera(-1,1,1,-1,0,1)
  const frame = new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,samples:high?0:4})
  if (!high) frame.depthTexture = new T.DepthTexture(1,1)
  const sum = new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false})
  const combine = pass(new T.ShaderMaterial({
    vertexShader,fragmentShader:`
      varying vec2 vUv;
      uniform sampler2D image;
      uniform float weight;
      void main(){gl_FragColor=vec4(texture2D(image,vUv).rgb*weight,1.);}
    `,uniforms:{image:{value:frame.texture},weight:{value:1}},transparent:true,
    depthWrite:false, depthTest:false,blending:T.AdditiveBlending
  }))
  const uniforms = {
    picture:{value:high?sum.texture:frame.texture}, depth:{value:frame.depthTexture},
    focus:{value:.5},aperture:{value:.01}
  }
  const post = pass(new T.ShaderMaterial({
    uniforms,vertexShader,fragmentShader:grade,depthWrite:false,depthTest:false,
    defines:high?{}:{PREVIEW:1}
  }))
  const size = (width:number,height:number) => {
    renderer.setSize(width,height,false)
    frame.setSize(width,height)
    if (high) sum.setSize(width,height)
  }
  const draw = (t:number, samples=1) => {
    let {focus,aperture} = world.update(t)
    uniforms.focus.value=focus
    uniforms.aperture.value=aperture*camera.projectionMatrix.elements[5]*.5
    const origin = camera.position.clone()
    const source = sun.position.clone()
    if (high) {
      renderer.setRenderTarget(sum)
      renderer.clear()
      combine.material.uniforms.weight.value = 1/samples
    }
    const group = Math.ceil(samples/6)
    for (let i=0;i<samples;i++) {
      if (high && samples>=24 && i%group===0) {
        // 180-degree shutter. Samples stay inside this frame, including at hard cuts.
        const lens = world.update(t+(i+.5*group)/samples/60)
        focus=lens.focus
        aperture=lens.aperture
        origin.copy(camera.position)
      }
      if (high && samples>1) {
        // Equal-area aperture sampling with independent subpixel and sun offsets.
        const range = Math.sqrt((i+.5)/samples)
        const x = Math.cos(i*2.399963)*range*aperture, y = Math.sin(i*2.399963)*range*aperture
        camera.position.copy(origin)
        camera.translateX(x)
        camera.translateY(y)
        camera.updateProjectionMatrix()
        const m = camera.projectionMatrix.elements
        m[8] = -x*m[0]/focus + ((i*.754877666+.5)%1-.5)*2/canvas.width
        m[9] = -y*m[5]/focus + ((i*.569840296+.5)%1-.5)*2/canvas.height
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
        sun.position.x = source.x + .037*range*Math.cos(i*1.36)
        sun.position.z = source.z + .037*range*Math.sin(i*1.36)
      }
      renderer.setRenderTarget(frame)
      renderer.render(scene,camera)
      if (high) {
        renderer.setRenderTarget(sum)
        renderer.autoClear=false
        renderer.render(combine,quadCamera)
        renderer.autoClear=true
      }
    }
    sun.position.copy(source)
    renderer.setRenderTarget(null)
    renderer.render(post,quadCamera)
  }
  // Warm up the water and bubble shaders before interactive playback starts.
  if (!high) {
    size(48,27)
    draw(6)
  }
  return {renderer,draw,size}
}
