import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { launch, openFilm, player, frame } from './browser.mjs'

const start = performance.now()
const samples = Number(process.env.SIMREADY_SAMPLES ?? 72)
assert(Number.isInteger(samples) && samples>=1 && samples<=192)
const fps = 30
const stills = new Map([[65,'Breakfast'],[197,'Pour'],[255,'Ripples'],[449,'Finale']])
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const output = '../output'
const stage = mkdtempSync(join(output,'render-'))
const filename = 'First-Light.mp4'
const temp = join(stage,filename)
const info = { samples, fps, frames:450, width:1920, height:1080, stills:{}, repeatedFrames:[] }
const browser = await launch()
let proc
try {
  const {page,details,errors} = await openFilm(browser, player+'?capture',1920,1080)
  info.gpu = details.gpu
  info.browser = browser.version()
  info.ffmpeg = execFileSync('ffmpeg',['-version'],{encoding:'utf8'}).split('\n')[0]
  assert.deepEqual(details.size,[1920,1080])
  // Check reproducibility even when seeking across shot boundaries.
  const checks = new Map()
  for (const i of [65,197,255,449]) checks.set(i,hash(await frame(page,i,samples)))
  const encodingStart = performance.now()
  const args = [
    '-hide_banner','-loglevel','error','-nostdin','-f','image2pipe','-framerate',String(fps),
    '-vcodec','png','-i','pipe:0','-an','-c:v','libx264','-threads','4','-preset','slow','-crf','15',
    '-vf','scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
    '-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709','-movflags','+faststart',
    '-bsf:v','h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:sample_aspect_ratio=1/1',
    '-metadata','title=First Light',
    '-metadata','artist=NVIDIA SimReady models · CodePawl GLB conversion',
    '-metadata','copyright=CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ (models)',
    '-metadata','comment=Sources https://huggingface.co/datasets/nvidia/simready-assets and https://huggingface.co/datasets/codepawl/simready-glb • Staged, reglazed, lit and animated in Three.js. See First-Light-credits.md.',
    temp
  ]
  proc = spawn('ffmpeg',args,{stdio:['pipe','ignore','inherit']})
  const completed = once(proc,'close')
  let pipeError
  proc.stdin.on('error',e=>{pipeError=e})
  for (let i=0;i<info.frames;i++) {
    const png = await frame(page,i,samples)
    if (errors.length) throw Error(errors.join('\n'))
    if (pipeError) throw pipeError
    if (checks.has(i)) {
      assert.equal(hash(png),checks.get(i),'Inconsistent frame '+i)
      info.repeatedFrames.push(i)
      const name=stills.get(i)+'.png'
      writeFileSync(join(stage,name),png)
      info.stills[name]={frame:i,sha256:hash(png)}
    }
    if (!proc.stdin.write(png)) await once(proc.stdin,'drain')
    if ((i+1)%30===0) console.log(`${i+1}/450 · ${((performance.now()-encodingStart)/1000).toFixed(1)}s`)
  }
  proc.stdin.end()
  const [code] = await completed
  assert.equal(code,0,'FFmpeg failed')
  info.renderAndEncodeSeconds = (performance.now()-encodingStart)/1000
  const probe = JSON.parse(execFileSync('ffprobe',[
    '-v','error','-select_streams','v:0','-count_frames','-show_entries',
    'stream=codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,nb_read_frames,duration,color_space,color_primaries,color_transfer,display_aspect_ratio',
    '-of','json',temp
  ]))
  const s=probe.streams[0]
  assert.deepEqual([s.codec_name,s.width,s.height,s.pix_fmt,s.avg_frame_rate,+s.nb_read_frames,+s.duration],
    ['h264',1920,1080,'yuv420p','30/1',450,15])
  assert.deepEqual([s.color_space,s.color_primaries,s.color_transfer,s.display_aspect_ratio],
    ['bt709','bt709','bt709','16:9'])
  info.stream=s
  info.bytes=statSync(temp).size
  info.sha256=hash(readFileSync(temp))
  info.totalSeconds=(performance.now()-start)/1000
  writeFileSync(join(stage,'render-measurements.json'),JSON.stringify(info,null,2)+'\n')
  for (const file of [filename,...Object.keys(info.stills),'render-measurements.json']) {
    renameSync(join(stage,file),join(output,file))
  }
  console.log(info)
} finally {
  if (proc && proc.exitCode===null) proc.kill()
  await browser.close()
  rmSync(stage,{recursive:true,force:true})
}
