import './style.css'
import { makeFilm } from './lens'
import sources from '../assets.json'

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const canvas = document.querySelector('canvas')!
const params = new URLSearchParams(location.search)
const capture = params.has('capture')
const range = get<HTMLInputElement>('time')
const play = get<HTMLButtonElement>('play')
const status = get('status')
const dialog = document.querySelector('dialog')!
const duration = 15
let playing = false, loop = false, time = 0, base = 0, raf = 0

declare global {
  interface Window {
    film?: { frame: (frame:number, samples?: number) => void, gpu:string, readyMs:number, size:number[] }
  }
}

async function boot() {
  if (capture) document.documentElement.classList.add('capture')
  const film = await makeFilm(canvas,capture)
  const gl = film.renderer.getContext()
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'WebGL 2'
  const resize = () => {
    const width = capture ? Number(params.get('width') ?? 1920) :
      Math.min(1600, Math.round(canvas.clientWidth*Math.min(devicePixelRatio,1.5)/16)*16)
    film.size(width,width*9/16)
    film.draw(time)
  }
  resize()
  const frame = (i:number,samples=1) => film.draw(i/30,samples)
  window.film = {frame, gpu, readyMs:performance.now(),size:[canvas.width,canvas.height]}
  status.hidden=true
  if (capture) return
  const seek = (t:number) => {
    time = Math.min(duration,Math.max(0,t))
    range.value=String(time)
    range.style.setProperty('--progress',`${time/duration*100}%`)
    get('current').textContent = '00:'+String(Math.floor(time)).padStart(2,'0')
    film.draw(time)
  }
  const tick = (now:number) => {
    let t=(now-base)/1000
    if (loop && t>=duration) {
      base+=duration*1000
      t-=duration
    }
    seek(t)
    if (time>=duration) pause()
    else if (playing) raf=requestAnimationFrame(tick)
  }
  const pause = () => {
    cancelAnimationFrame(raf)
    playing=false
    play.classList.remove('playing')
    play.setAttribute('aria-label','Play')
  }
  const jump = (t:number) => {
    seek(t)
    base=performance.now()-time*1000
  }
  const toggle = () => {
    if (playing) return pause()
    if (time>=duration) seek(0)
    base=performance.now()-time*1000
    playing=true
    play.classList.add('playing')
    play.setAttribute('aria-label','Pause')
    raf=requestAnimationFrame(tick)
  }
  const fullscreenButton = get('fullscreen')
  const fullscreen = async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    else if (!fullscreenButton.hidden) {
      try {
        await document.documentElement.requestFullscreen()
      } catch (error) {
        if (!(error instanceof TypeError)) throw error
        fullscreenButton.hidden=true
      }
    }
  }
  play.disabled=false
  play.onclick=canvas.onclick=toggle
  get('restart').onclick=()=>jump(0)
  get('loop').onclick=event=>{
    loop=!loop
    ;(event.currentTarget as HTMLElement).setAttribute('aria-pressed', String(loop))
  }
  fullscreenButton.onclick=fullscreen
  if (!document.fullscreenEnabled) fullscreenButton.hidden=true
  range.oninput=()=>jump(Number(range.value))
  get('credits').onclick=()=>{ pause(); dialog.showModal() }
  get('close').onclick=()=>dialog.close()
  const credits = document.querySelector<HTMLAnchorElement>('a.download')!
  credits.href=window.embedded?.['./credits.md'] ?? credits.href
  const markdown=await (await fetch(credits.href)).text()
  for (const [id] of Object.values(sources)) {
    const line=markdown.split('\n').find(s=>s.includes(id))
    const link=document.createElement('a')
    link.href=line?.split('](')[1]?.split(')')[0] ?? 'https://huggingface.co/datasets/codepawl/simready-glb'
    link.textContent=id
    link.target='_blank'
    link.rel='noopener noreferrer'
    const li=document.createElement('li')
    li.appendChild(link)
    get('models').appendChild(li)
  }
  window.addEventListener('keydown',event=>{
    if (dialog.open || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.code==='Space' && !(event.target instanceof HTMLButtonElement)) toggle()
    else if (event.code==='ArrowRight') jump(time+.5)
    else if (event.code==='ArrowLeft') jump(time-.5)
    else if (event.code==='Home') jump(0)
    else if (event.code==='KeyF' && document.fullscreenEnabled) void fullscreen()
    else return
    event.preventDefault()
  })
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) pause() })
  window.addEventListener('resize',resize)
}
boot().catch(e=>{
  console.error(e)
  status.hidden=false
  status.textContent='Could not load the scene. Check WebGL 2 and the local models.'
})
