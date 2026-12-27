import * as T from 'three'

export function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

function soften(canvas: HTMLCanvasElement, blur:number) {
  const output = document.createElement('canvas')
  output.width=canvas.width
  output.height=canvas.height
  const ctx=output.getContext('2d')!
  ctx.filter=`blur(${blur}px)`
  ctx.drawImage(canvas,0,0)
  return output
}

function windowLight() {
  const c = document.createElement('canvas')
  c.width = c.height = 1024
  const ctx = c.getContext('2d')!
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, 1024, 1024)
  ctx.save()
  ctx.translate(512,512)
  ctx.rotate(.23)
  ctx.fillStyle = '#262626'
  for (const x of [-455, -170, 246]) ctx.fillRect(x, -740, 34, 1480)
  for (const y of [-310, 142, 413]) ctx.fillRect(-740, y, 1480, 38)
  const rand = random(77)
  for (let branch = 0; branch < 20; branch++) {
    const angle = Math.PI * 2 * rand()
    const gap = 145 + rand() * 225
    for (let n = 0; n < 26; n++) {
      const a = angle + .5 * (rand() - .5)
      const r = gap + rand() * 260
      ctx.fillStyle = `rgba(0,0,0,${.32 + rand() * .48})`
      ctx.beginPath()
      ctx.ellipse(r * Math.cos(a), r * Math.sin(a), 9 + rand() * 16, 22 + rand() * 42, rand() * 3, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.restore()
  return new T.CanvasTexture(soften(c,9))
}

export function lighting(scene: T.Scene, renderer: T.WebGLRenderer, high: boolean) {
  const room = new T.Scene()
  room.background = new T.Color(.105,.102,.092)
  function panel(x: number, y: number, z: number, w: number, h: number, color: T.Color) {
    const obj = new T.Mesh(new T.PlaneGeometry(w,h), new T.MeshBasicMaterial({color,side:T.DoubleSide}))
    obj.position.set(x,y,z)
    obj.lookAt(0,0,0)
    room.add(obj)
  }
  for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
    panel(-2, .4+j*1.26, -1.35+i*.70, .63, 1.19, new T.Color(6.4,6.7,7.5))
  }
  panel(2.1,1,1.1,1.3,2.8,new T.Color(1.31,1.36,1.61))
  panel(.2,1.5,-2.3,2,1.1,new T.Color(1.45,1.68,2.15))
  panel(0,-1,0,6,6,new T.Color(.25,.115,.048))
  panel(-.3,.4,2.2,.45,2.4,new T.Color(1.6,1.56,1.48))
  const pmrem = new T.PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(room, .025, .1, 10).texture
  pmrem.dispose()
  room.traverse(o => { if (o instanceof T.Mesh) { o.geometry.dispose(); o.material.dispose() } })
  scene.environmentIntensity = .48
  scene.background = new T.Color('#564535')
  scene.add(new T.HemisphereLight(0xdaedff,0xffbb84,.29))
  const sun = new T.SpotLight(0xffdda2, 23, 0, .39, .24, 2)
  sun.position.set(-1.15,1.32,-1.10)
  sun.target.position.set(-.03,0,.025)
  sun.castShadow = true
  sun.map = windowLight()
  sun.shadow.mapSize.setScalar(high ? 2048 : 1536)
  sun.shadow.camera.near = .8
  sun.shadow.camera.far = 3.5
  sun.shadow.bias = -.000045
  sun.shadow.normalBias = .00046
  sun.shadow.radius = high ? 2.4 : 4
  scene.add(sun, sun.target)
  const bounce = new T.DirectionalLight(0xd8ecff,.41)
  bounce.position.set(1,.86,.42)
  scene.add(bounce)
  return sun
}

const noise = `
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * .1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise(vec2 st) {
  vec2 i = floor(st), u = fract(st);
  u = u * u * (3. - 2. * u);
  return mix(mix(hash21(i),hash21(i+vec2(1.,0.)),u.x),
             mix(hash21(i+vec2(0.,1.)),hash21(i+vec2(1.,1.)),u.x),u.y);
}
`

function surface(shaderCode: string, roughness: number) {
  const mat = new T.MeshStandardMaterial({roughness})
  mat.customProgramCacheKey = () => shaderCode
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec2 st;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      st = position.xy;
    `)
    shader.fragmentShader = 'varying vec2 st;\n' + noise + shader.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + shaderCode)
  }
  return mat
}

export function table(scene: T.Scene) {
  const timber = surface(`
    vec2 p = mat2(.963,.27,-.27,.963)*st;
    float board = (p.y+.057)/.128;
    float join = min(fract(board), 1.-fract(board));
    float shade = hash21(vec2(33.,floor(board)));
    p.x += shade*2.;
    float bend = noise(p*vec2(5.,19.)) * .004 + noise(p*vec2(17.,57.)) * .00092;
    p.y += bend + .0012*sin(p.x*41.+p.y*28.);
    float wide = noise(p*vec2(4.2,91.));
    float fiber = noise(p*vec2(11.,810.));
    float line = noise(p*vec2(38.,1980.));
    float growth = smoothstep(.7,.94,noise(p*vec2(5.,270.))+.25*wide);
    float grain = .31*wide+.25*fiber+.18*line+.21*shade-.18*growth;
    vec3 wood = mix(vec3(.048,.017,.009),vec3(.278,.138,.068),clamp(grain,0.,1.));
    wood *= .67 + .28*noise(p*vec2(310.,1700.)) + .34*noise(p*vec2(91.,218.));
    wood *= .24 + .76*smoothstep(.001,.007,join);
    wood += vec3(.012,.009,.006)*smoothstep(.006,.009,join)*(1.-smoothstep(.009,.019,join));
    diffuseColor.rgb = wood;
  `,.59)
  const top = new T.Mesh(new T.PlaneGeometry(3.2,1.60),timber)
  top.position.z = .17
  top.rotation.x = -Math.PI / 2
  top.receiveShadow = true
  scene.add(top)
  const cotton = surface(`
    float stripe = abs(abs(st.x) - .147);
    float lines = max(1.-smoothstep(.0028,.0031,stripe),1.-smoothstep(.0005,.00085,abs(stripe-.0068)));
    vec2 warp = st*7450.;
    float falloff = clamp(1. - max(fwidth(warp.x), fwidth(warp.y))*.15,0.,1.);
    float fiber = .945 + falloff*(.065*sin(warp.x) + .069*cos(warp.y));
    vec3 linen = mix(vec3(.57,.491,.366),vec3(.041,.109,.118),lines);
    diffuseColor.rgb = linen * fiber * (.82+.23*noise(st*vec2(900.,550.)));
  `,.93)
  const geo = new T.PlaneGeometry(.34,.80,155,88)
  const pos = geo.attributes.position
  for (let i=0; i<pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i)
    const amount = T.MathUtils.smoothstep(Math.abs(y),.23,.41)
    const folds = .0018 * Math.sin(x*73 + Math.sin(y*28.)) + .00135 * Math.cos(y*44.5 + 26*x)
    const hem = .0008 * Math.exp(-Math.pow((Math.abs(x)-.166)/.002,2))
    pos.setZ(i,.001 + hem + (.0033 + folds)*amount)
  }
  geo.computeVertexNormals()
  const cloth = new T.Mesh(geo,cotton)
  cloth.rotation.order = 'YXZ'
  cloth.rotation.set(-Math.PI/2,-.16,0)
  cloth.position.set(-.177,.0001,.018)
  cloth.castShadow = cloth.receiveShadow = true
  scene.add(cloth)
}

// Project the actual mesh underside onto the supporting plane at several blur radii.
export function contact(model: T.Object3D, ground: number) {
  const box = new T.Box3().setFromObject(model,true)
  const width = box.max.x-box.min.x+.085, depth = box.max.z-box.min.z+.085
  const center = box.getCenter(new T.Vector3())
  const density = 1350
  const buffer = document.createElement('canvas'), c = document.createElement('canvas')
  buffer.width = c.width = Math.ceil(width*density)
  buffer.height = c.height = Math.ceil(depth*density)
  const raster = buffer.getContext('2d')!, out = c.getContext('2d')!
  const v = new T.Vector3()
  const heights = new Float32Array(c.width*c.height).fill(1)
  const mask = raster.createImageData(c.width,c.height)
  model.traverse(mesh => {
    if (!(mesh instanceof T.Mesh)) return
    const attr = mesh.geometry.attributes.position, index = mesh.geometry.index
    const coords = new Float32Array(attr.count*3)
    for (let i=0;i<attr.count;i++) {
      v.fromBufferAttribute(attr,i).applyMatrix4(mesh.matrixWorld)
      coords[3*i] = (v.x-center.x+width/2)*density
      coords[3*i+1] = v.y-ground
      coords[3*i+2] = (v.z-center.z+depth/2)*density
    }
    for (let i=0; i<(index?.count ?? attr.count); i+=3) {
      const a=(index?.getX(i)??i)*3,b=(index?.getX(i+1)??i+1)*3,d=(index?.getX(i+2)??i+2)*3
      if (Math.min(coords[a+1],coords[b+1],coords[d+1])>.077) continue
      const ax=coords[a], az=coords[a+2], bx=coords[b], bz=coords[b+2], dx=coords[d], dz=coords[d+2]
      const det=(bx-ax)*(dz-az)-(bz-az)*(dx-ax)
      if (Math.abs(det)<.00001) continue
      const left=Math.ceil(Math.min(ax,bx,dx)), right=Math.max(ax,bx,dx)
      const back=Math.ceil(Math.min(az,bz,dz)), front=Math.max(az,bz,dz)
      for (let z=back; z<=front; z++) for (let x=left; x<=right; x++) {
        const u=((x-ax)*(dz-az)-(z-az)*(dx-ax))/det
        const w=((z-az)*(bx-ax)-(x-ax)*(bz-az))/det
        if (u<0 || w<0 || u+w>1) continue
        const y=(1-u-w)*coords[a+1]+u*coords[b+1]+w*coords[d+1]
        const pixel=z*c.width+x
        heights[pixel]=Math.min(heights[pixel],y)
      }
    }
  })
  for (let i=0;i<3;i++) {
    const h = [.005,.019,.071][i]
    for (let j=0; j<heights.length; j++) mask.data[4*j+3]=255*(1-heights[j]/h)
    raster.putImageData(mask,0,0)
    out.filter = `blur(${[2.4,8,19][i]}px)`
    out.globalAlpha = [.85,.66,.56][i]
    out.drawImage(buffer,0,0)
  }
  const mat = new T.MeshBasicMaterial({map:new T.CanvasTexture(c),transparent:true,depthWrite:false,color:0x130b04})
  const shadow = new T.Mesh(new T.PlaneGeometry(width,depth),mat)
  shadow.rotation.x = -Math.PI/2
  shadow.position.set(center.x, ground+.00014, center.z)
  return shadow
}

// A distant window above the far edge of the table. These highlights defocus through the lens.
export function background(scene: T.Scene) {
  const rand = random(140)
  const view = document.createElement('canvas')
  view.width=2048
  view.height=768
  const ctx = view.getContext('2d')!
  const gradient = ctx.createLinearGradient(0,0,0,768)
  gradient.addColorStop(0, '#b9cdb7')
  gradient.addColorStop(.54, '#546e5d')
  gradient.addColorStop(1,'#172725')
  ctx.fillStyle = gradient
  ctx.fillRect(0,0,2048,768)
  for (let i=0; i<580; i++) {
    const x=rand()*2048, y=rand()*768
    ctx.fillStyle=['#284943','#4d6150','#718357','#abb579','#f7da92','#243c32'][i%6]
    ctx.globalAlpha = .34+.45*rand()
    ctx.beginPath()
    ctx.ellipse(x,y,18+64*rand(),15+38*rand(),rand()*3,0,Math.PI*2)
    ctx.fill()
  }
  ctx.globalAlpha = 1
  ctx.drawImage(soften(view,20),0,0)
  for (let i=0; i<1500; i++) {
    const x=rand()*2048, y=rand()*768
    ctx.fillStyle = rand()<.3?'#e3eabc':'#fce49b'
    ctx.globalAlpha = .03 + (rand()**4)*.48
    ctx.beginPath()
    ctx.arc(x,y,rand()*13+1,0,Math.PI*2)
    ctx.fill()
  }
  ctx.globalAlpha=.8
  for (const x of [780,1210,1570]) {
    ctx.fillStyle='#152925'
    ctx.fillRect(x,0,38,768)
    ctx.fillStyle='#c7ad72'
    ctx.fillRect(x+34,0,6,768)
  }
  const map=new T.CanvasTexture(soften(view,5))
  map.colorSpace=T.SRGBColorSpace
  const backing = new T.Mesh(new T.PlaneGeometry(6,2.25), new T.MeshBasicMaterial({map,color:0xc9d3c6}))
  backing.position.set(0,.05,-1.4)
  scene.add(backing)
}

export function crumbs(scene: T.Scene) {
  const rand = random(123)
  const bits = new T.InstancedMesh(new T.DodecahedronGeometry(1,0),
    new T.MeshStandardMaterial({roughness:.81}),95)
  const flake = new T.Object3D()
  for (let i=0; i<bits.count; i++) {
    const t=rand()*Math.PI*2
    const r=.007+.018*rand(), size=.00028+.00092*rand()**2
    const [x,z]=[[-.084,.018],[-.064,.094],[-.20,.042],[-.21,.109],[-.104,-.043]][i%5]
    flake.position.set(x+Math.sin(t)*r,.0086+size*.28,z+Math.cos(t)*r)
    flake.rotation.set(rand()*.66,rand()*Math.PI,rand()*.54)
    flake.scale.set(size*1.33,size*.47,size*.76)
    flake.updateMatrix()
    bits.setMatrixAt(i,flake.matrix)
    bits.setColorAt(i,new T.Color(0x9d5228).lerp(new T.Color(0xf3bc64),rand()))
  }
  bits.castShadow=bits.receiveShadow=true
  scene.add(bits)
}
