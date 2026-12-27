import * as T from 'three'

const ease = (time: number, a: number, b: number) => T.MathUtils.smootherstep(time, a, b)
const axis = new T.Vector3(0,1,0)
const lip = new T.Vector3(.00005,.1597,.1318)
const start = 4.18, stop = 9.83
export const cupCenter = new T.Vector3(.084,0,.031)
export const rest = new T.Vector3(.159,0,-.139)
export const yaw = -1.02

function positionAt(t: number) {
  const up = ease(t,2.48,4.24) - ease(t,9.85,11.99)
  const tilt = .53*ease(t,3.12,4.54) + .153*ease(t,4.54,9.77) - .683*ease(t,9.77,11.47)
  const turn = yaw - up * .094
  const q = new T.Quaternion().setFromEuler(new T.Euler(tilt,turn,0,'YXZ'))
  const tip = lip.clone().applyQuaternion(q)
  const pouring = cupCenter.clone().add(new T.Vector3(.020+.002*Math.sin(2.1*t),.159+.006*Math.cos(1.12*t),-.005))
  const pos = rest.clone().lerp(pouring.sub(tip),up)
  pos.y += .035 * Math.sin(up*Math.PI)
  return { q, pos, tip:tip.add(pos), direction:new T.Vector3(0,0,1).applyAxisAngle(axis,turn) }
}

function steam() {
  const material = new T.ShaderMaterial({
    transparent:true, depthWrite:false, side:T.DoubleSide, blending:T.AdditiveBlending,
    uniforms:{time:{value:0},strength:{value:0}},
    vertexShader:`
      varying vec2 vUv;
      void main(){
        vUv=uv;
        vec4 center = modelViewMatrix*vec4(0.,0.,0.,1.);
        center.xy+=position.xy;
        gl_Position=projectionMatrix*center;
      }`,
    fragmentShader:`
      varying vec2 vUv;
      uniform float time,strength;
      void main(){
        float y=vUv.y, x=vUv.x-.5;
        float a=y*7.-time*1.8;
        float dx=x+.08*sin(a+sin(1.6*a+2.4*x))+.07*sin(2.6*y+time*1.4)-.15*y;
        float alpha=0.;
        for(int i=0;i<5;i++){
          float b=float(i);
          float w=.021+.036*y+.018*sin(3.*y+.75*b);
          float u=dx+.125*sin(b*1.7+a*.75)+(.03+.033*y)*sin(y*17.+b+time*.48);
          alpha+=exp(-u*u/(w*w))*(.55+.45*sin(b+3.*a+1.3*sin(8.*x)));
        }
        alpha*=smoothstep(0.,.15,y)*(1.-smoothstep(.19,.96,y))*(1.-smoothstep(.4,.5,abs(x)));
        gl_FragColor=vec4(1.,.88,.74,alpha*.066*strength);
      }`
  })
  const plume = new T.Mesh(new T.PlaneGeometry(.108,.154),material)
  plume.position.copy(cupCenter).y = .135
  plume.renderOrder = 4
  return plume
}

export function setupPour(scene: T.Scene, kettle: T.Group, shadow: T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>) {
  const shadowOffset = shadow.position.clone().sub(rest)
  const plume = steam()
  const liquid = new T.Mesh(new T.CircleGeometry(1,108),new T.MeshStandardMaterial({
    color:0x632303, roughness:.106, metalness:.13, envMapIntensity:1.45
  }))
  liquid.rotation.x = -Math.PI/2
  liquid.receiveShadow = true
  const wave = {time:{value:0},flow:{value:0},hit:{value:new T.Vector2()}}
  liquid.material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,wave)
    shader.fragmentShader = 'uniform float time,flow; uniform vec2 hit;\n' + shader.fragmentShader
      .replace('#include <color_fragment>',`
        #include <color_fragment>
        vec2 point=(vMapUv-.5)*2.;
        float dist=length(point-hit);
        float edge=length(point);
        float curl=sin(dist*32.-time*19.+sin(10.*point.y+time*4.2)*.54)+.45*sin(dist*54.+point.y*7.-time*23.+cos(18.*point.x+time*2.));
        float wake=flow*exp(-2.2*dist);
        float ring=smoothstep(.76,.93,edge);
        diffuseColor.rgb=mix(vec3(.032,.006,.0008),vec3(.248,.061,.005),.18+.65*ring+.11*point.x);
        diffuseColor.rgb+=vec3(.061,.012,.002)*wake*(1.3+curl);
      `).replace('#include <normal_fragment_maps>',`
        #include <normal_fragment_maps>
        vec2 slope=normalize(point-hit+vec2(.001))*wake*(.085*curl+.49*exp(-dist*10.));
        slope+=.114*ring*normalize(point+vec2(.0001));
        normal=normalize(normal+mat3(viewMatrix)*vec3(slope.x,0.,-slope.y));
      `).replace('#include <opaque_fragment>',`
        // Four panes of the key window reflected in the rippling surface.
        vec3 ray = inverseTransformDirection(reflect(-normalize(vViewPosition), normal), viewMatrix);
        vec2 q = (ray.xz / max(.15,ray.y)) + vec2(.26,.40);
        q = mat2(.91,.414,-.414,.91)*q;
        vec2 windowMask = 1.-smoothstep(vec2(.105,.145),vec2(.135,.18),abs(q));
        vec2 frameMask = smoothstep(vec2(.003),vec2(.020),abs(q));
        float glint = windowMask.x*windowMask.y*frameMask.x*frameMask.y;
        float rimLight = smoothstep(.854,.93,edge)*(1.-smoothstep(.926,.99,edge));
        outgoingLight += (.33*glint+.062*rimLight)*vec3(.83,.88,1.);
        #include <opaque_fragment>
      `)
  }
  // A white texel enables the standard material's transformed map coordinates.
  liquid.material.map = new T.DataTexture(new Uint8Array([255,255,255,255]),1,1)
  liquid.material.map.needsUpdate = true
  const sides = 14, steps = 49
  const geometry = new T.PlaneGeometry(1,1,sides,steps)
  const stream = new T.Mesh(geometry,new T.MeshStandardMaterial({
    color:0x9d4311,roughness:.071,metalness:.18,envMapIntensity:1.83,side:T.DoubleSide
  }))
  stream.frustumCulled = false
  stream.castShadow = true
  const foam = new T.InstancedMesh(new T.SphereGeometry(.001,10,6),
    new T.MeshStandardMaterial({color:0x6a2c0d,metalness:.52,roughness:.117,envMapIntensity:1.72}),76)
  foam.frustumCulled = false
  const bead = new T.Object3D()
  scene.add(liquid,plume,stream,foam)
  const locations = geometry.attributes.position as T.BufferAttribute
  const gravity = 9.81
  return (t: number) => {
    const pose = positionAt(t)
    kettle.position.copy(pose.pos)
    kettle.quaternion.copy(pose.q)
    shadow.position.x = pose.pos.x+shadowOffset.x
    shadow.position.z = pose.pos.z+shadowOffset.z
    shadow.material.opacity = Math.exp(-pose.pos.y*95)
    const fill = T.MathUtils.clamp((t-start-.1)/(stop-start),0,1)
    const level = .013 + .039*fill
    const radius = .0489 - Math.pow((level-.029)/.024,2)*.0044
    liquid.position.copy(cupCenter).y = level
    liquid.scale.setScalar(radius)
    liquid.visible = t>start+.094
    const energy = ease(t,start+.09,start+.37) - ease(t,stop+.05,stop+1.10)
    wave.time.value = plume.material.uniforms.time.value = t
    wave.flow.value = energy
    plume.material.uniforms.strength.value = ease(t,start,start+3.2)
    const velocity = .46
    const flight = (Math.sqrt(velocity*velocity + 2*gravity*(pose.tip.y-level+.001))-velocity)/gravity
    stream.visible = t>start && t<stop+flight
    const top = Math.max(0,t-stop), end = Math.min(flight,t-start)
    const impact = positionAt(Math.min(stop,t-flight))
    const contact = impact.tip.addScaledVector(impact.direction,flight*.178)
    wave.hit.value.set((contact.x-cupCenter.x)/radius,(cupCenter.z-contact.z)/radius)
    if (stream.visible) {
      for (let j=0;j<=steps;j++) {
        const dt = T.MathUtils.lerp(top,end,j/steps)
        const past = positionAt(t-dt)
        const center = past.tip.addScaledVector(past.direction, dt*.178)
        // The first few millimetres follow the downturned lip before free fall.
        const lipBlend = Math.exp(-dt*210)
        center.addScaledVector(past.direction,-.0029*lipBlend-.0049*Math.exp(-dt*710))
        center.y += .0041*lipBlend+.0009*Math.exp(-dt*710)-velocity*dt-gravity*dt*dt*.5
        const ripple = 1+.044*Math.sin(125*t-225*dt)+.057*Math.sin(81*t-161*dt)
        const r = .0033*ripple*Math.sqrt(velocity/(velocity+gravity*dt))*
          (.09+.91*(ease(t-dt,start,start+.23)-ease(t-dt,stop-.21,stop)))
        for (let i=0;i<=sides;i++) {
          const theta = i/sides*Math.PI*2
          const rr = r*(1+.055*Math.cos(3*theta+.26*j+12*t))
          locations.setXYZ(j*(sides+1)+i,center.x+rr*Math.cos(theta),center.y,center.z+rr*Math.sin(theta))
        }
      }
      locations.needsUpdate = true
      geometry.computeVertexNormals()
    }
    foam.visible = energy>.001
    if (foam.visible) {
      for (let i=0;i<foam.count;i++) {
        const phase = (t*(.83+(i%7)*.09)+i*.618)%1
        const angle = 25.4*Math.sin(i*117.2)+phase*.85
        const distance = .0015 + (.019+.006*Math.cos(i*76.))*phase*phase
        const size = energy*(.32+(i%5)*.15)*Math.sin(Math.PI*phase)
        bead.position.set(cupCenter.x+wave.hit.value.x*radius+distance*Math.cos(angle),
          level+.00008,cupCenter.z-wave.hit.value.y*radius+distance*Math.sin(angle))
        bead.scale.set(size,size*.82,size)
        bead.updateMatrix()
        foam.setMatrixAt(i,bead.matrix)
      }
      foam.instanceMatrix.needsUpdate=true
    }
  }
}
