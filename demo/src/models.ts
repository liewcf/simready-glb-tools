import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import sources from '../assets.json'

declare global {
  interface Window { embedded?: Record<string, string> }
}

export async function loadModels(renderer: T.WebGLRenderer) {
  const manager = new T.LoadingManager()
  manager.setURLModifier(url => window.embedded?.[url] ?? url)
  const ktx2 = new KTX2Loader(manager).setTranscoderPath('./basis/').setWorkerLimit(1).detectSupport(renderer)
  const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx2)
  const models = {} as Record<keyof typeof sources, T.Group>
  try {
    await Promise.all((Object.keys(sources) as (keyof typeof sources)[]).map(async name => {
      const { scene } = await loader.loadAsync(`./models/${name}.glb`)
      scene.name = name
      scene.traverse(mesh => {
        if (!(mesh instanceof T.Mesh)) return
        mesh.castShadow = mesh.receiveShadow = true
        const m = mesh.material as T.MeshStandardMaterial
        m.map && (m.map.anisotropy = 4)
        m.shadowSide = T.FrontSide
        if (name === 'cup') mesh.material = glaze()
        if (name === 'kettle') {
          m.roughness = .82
          m.onBeforeCompile = shader => {
            shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
              #include <roughnessmap_fragment>
              vec2 xy = vMapUv * vec2(310., 2900.);
              float patina = fract(sin(dot(floor(xy),vec2(32.423,91.765)))*5291.);
              roughnessFactor *= .89 + .22 * patina;
            `)
          }
          m.envMapIntensity = 1.35
        }
        if (name === 'spoon') m.envMapIntensity = 1.6
        if (name === 'berry' || name === 'half') m.roughness = 0.78
      })
      models[name] = scene
    }))
  } finally {
    ktx2.dispose()
  }
  return models
}

// Retain the original curved mug, replacing its printed graphic with a two-tone glaze.
function glaze() {
  const material = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25 })
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vessel;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vessel = position * 0.06908119 + vec3(0., .03188486, .01388516);
    `)
    shader.fragmentShader = 'varying vec3 vessel;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      float height = vessel.y;
      float radius = length(vessel.xz);
      float rim = .0586 + .00042 * sin(168. * vessel.x) + .00024 * sin(222. * vessel.z);
      float inside = 1. - smoothstep(.0491,.0502,radius + abs(height-.031)*.085 + max(0.,height-.047)*.29);
      float inner = max(inside*smoothstep(.004,.009,height), smoothstep(rim, rim+.00055, height)) * (1. - smoothstep(.049,.054,radius));
      float stripe = 1. - smoothstep(.00042, .00073, abs(height-rim+.0027));
      vec3 sea = mix(vec3(.014,.119,.135),vec3(.039,.239,.235),smoothstep(.016,.060,height));
      vec3 clay = mix(sea,vec3(.84,.69,.49),stripe * (1.-smoothstep(.049,.054,radius)));
      vec3 porcelain = vec3(.94,.83,.66);
      vec3 p = floor(vessel * 3200.);
      float speckle = fract(sin(dot(p,vec3(41.3,91.73,23.12))) * 4158.);
      diffuseColor.rgb = mix(clay,porcelain,inner) * (1.-.38*smoothstep(.982,1.,speckle));
    `)
  }
  return material
}
