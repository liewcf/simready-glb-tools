import * as T from 'three'
import { loadModels } from './models'
import { background, contact, crumbs, lighting, table } from './set'
import { cupCenter, rest, setupPour, yaw } from './pour'

type XYZ = [number,number,number]
const mix = (a:XYZ,b:XYZ,t:number) => new T.Vector3(...a).lerp(new T.Vector3(...b),t)

export function cameraAt(camera: T.PerspectiveCamera, t: number) {
  let target: T.Vector3, subject: T.Vector3, aperture: number
  if (t < 3.6) {
    const s=t/3.6
    camera.position.copy(mix([.055,.365,.59],[-.030,.305,.598],s))
    camera.position.z -= .022*Math.sin(s*Math.PI)
    target=mix([0,.071,-.016],[.009,.089,-.009],s)
    subject=mix([-.097,.034,.061],[.084,.051,.031],T.MathUtils.smootherstep(s,.20,.98))
    aperture=.0054
    camera.fov=31
  } else if (t < 8.1) {
    const s=(t-3.6)/4.5
    camera.position.copy(mix([-.085,.212,.399],[.098,.236,.353],s))
    camera.position.z += .012*Math.sin(s*Math.PI)
    target=mix([.092,.092,.018],[.082,.084,.026],s)
    subject=mix([.098,.153,.026],[.084,.056,.048],T.MathUtils.smootherstep(s,.08,.83))
    aperture=.0044
    camera.fov=31.5
  } else if (t < 11.5) {
    const s=(t-8.1)/3.4
    camera.position.copy(mix([.091,.27,.14],[.003,.312,.119],s))
    target=mix([.074,.045,.04],[.055,.045,.033],s)
    subject=cupCenter.clone().setY(.052)
    aperture=.0041
    camera.fov=30
  } else {
    const s=(t-11.5)/3.5
    camera.position.copy(mix([.002,.610,.449],[.077,.594,.483],1-Math.pow(1-s,1.6)))
    target=mix([.001,.083,-.029],[.004,.064,-.019],s)
    subject=cupCenter.clone().setY(.056)
    aperture=.0031
    camera.fov=34
  }
  camera.lookAt(target)
  camera.updateMatrixWorld()
  camera.updateProjectionMatrix()
  const focus = -subject.applyMatrix4(camera.matrixWorldInverse).z
  return {focus,aperture}
}

export async function makeScene(renderer: T.WebGLRenderer, high: boolean) {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(31,16/9,.018,4)
  const models = await loadModels(renderer)
  const sun = lighting(scene,renderer,high)
  table(scene)
  background(scene)
  crumbs(scene)
  const place = (model: T.Group, x:number, y:number, z:number, ry:number, scale=1) => {
    model.position.set(x,y,z)
    model.rotation.y=ry
    model.scale.setScalar(scale)
    scene.add(model)
    const shade=contact(model,y)
    scene.add(shade)
    return shade
  }
  const kettleShadow = place(models.kettle,rest.x,0,rest.z,yaw)
  place(models.cup,cupCenter.x,0,cupCenter.z,1.25)
  place(models.spoon,.138,0,.111,1.66)
  const board = new T.Group()
  models.board.rotation.z = -Math.PI/2
  models.board.position.set(-.13994,.00245,0)
  board.add(models.board)
  place(board,-.125,.0013,.024,.12)
  const onBoard = .00853
  place(models.crescent,-.170,onBoard,-.014,1.32)
  place(models.pastry,-.126,onBoard,.069,-1.29,.88)
  place(models.half,-.050,onBoard,-.028,-.75)
  const fruit = models.orange
  const shade = place(fruit,.024,0,-.103,-.42)
  const resting = fruit.quaternion.clone()
  const rollAxis = new T.Vector3(1,0,.293).normalize()
  const floor = new T.Box3()
  const roll = (t:number) => {
    const remaining = .339*Math.max(0,1-t/2.6)**2
    fruit.quaternion.setFromAxisAngle(rollAxis,-remaining*Math.hypot(1,.293)/.0367).multiply(resting)
    const x=.025+.293*remaining, z=-.103-remaining
    const center=new T.Vector3(0,.0364,0).applyQuaternion(fruit.quaternion)
    fruit.position.set(x-center.x,0,z-center.z)
    fruit.position.y = -floor.setFromObject(fruit,true).min.y
    shade.position.x=x
    shade.position.z=z
  }
  place(models.grapes,-.131,.00128,-.137,.23,.93)
  place(models.berry,-.017,onBoard,.081,1.11)
  place(models.berry.clone(),-.033,onBoard,.05,-1.87,.94)
  place(models.berry.clone(),-.028,onBoard,.022,.04,.84)
  place(models.berry.clone(),-.225,onBoard,.077,-.31,1.04)
  const pour = setupPour(scene,models.kettle,kettleShadow)
  return {scene,camera,sun, update(t:number) {
    roll(t)
    pour(t)
    sun.target.position.x = -.03 + .012*Math.sin(.36*t)
    sun.target.position.z = .025+.009*Math.sin(.57*t)
    return cameraAt(camera,t)
  }}
}
