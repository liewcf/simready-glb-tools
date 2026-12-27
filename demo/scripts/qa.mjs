import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { preview } from 'vite'
import { launch, openFilm, player } from './browser.mjs'

const browser = await launch()
const results = {browser:browser.version(),runs:[]}
let server

async function check(url, label, w, h, benchmark) {
  const {page,details,errors,warnings} = await openFilm(browser,url,w,h)
  const run = {label,viewport:[w,h],...details,errors,warnings}
  results.runs.push(run)
  assert.equal(page.url(),url)
  assert.match(await page.title(),/^First Light/)
  assert.equal(await page.locator('vite-error-overlay').count(),0)
  await page.locator('#models li').first().waitFor({state:'attached'})
  assert.equal(await page.locator('#models li').count(),10)
  assert.equal(await page.locator('canvas').isVisible(),true)
  assert.equal(await page.locator('#status').isVisible(),false)
  assert.equal(await page.locator('.project').getAttribute('href'),'https://github.com/liewcf/simready-glb-tools#quick-start')
  assert(await page.locator('.project').isVisible())
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const time = page.locator('#time')
  const play = page.locator('#play')
  const move = async t => time.evaluate((el,t)=>{
    el.value=String(t)
    el.dispatchEvent(new Event('input'))
  },t)
  const first = await page.locator('canvas').screenshot()
  await play.click()
  await page.waitForFunction(()=>Number(document.querySelector('#time').value)>.25)
  await play.click()
  assert.equal(await play.getAttribute('aria-label'),'Play')
  const position = await time.inputValue()
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  assert.equal(await time.inputValue(),position)
  await move(6.25)
  await time.press('ArrowRight')
  assert.equal(await time.inputValue(),'6.75')
  assert.equal(await page.locator('#current').innerText(),'00:06')
  assert(!(await page.locator('canvas').screenshot()).equals(first))
  await time.blur()
  await page.mouse.move(2,2)
  if (label!=='Vite') await page.screenshot({path:'../output/Preview-'+label+'.png'})
  await page.locator('#credits').click()
  assert.equal(await page.locator('dialog').isVisible(),true)
  assert.equal(await page.locator('dialog').getByRole('link',{name:'CC BY 4.0'}).count(),1)
  assert((await page.locator('a.download').getAttribute('href')).startsWith(label==='Vite' ? 'http://127.0.0.1' : 'data:text/markdown'))
  await page.keyboard.press('Escape')
  assert(!await page.locator('dialog').isVisible())
  await page.locator('#loop').click()
  await move(14.92)
  await play.click()
  await page.waitForFunction(()=>Number(document.querySelector('#time').value)<2)
  await play.click()
  await page.locator('#loop').click()
  await move(14.92)
  await play.click()
  // The slider can round up to 15 before the last frame pauses playback.
  await page.waitForFunction(()=>!document.querySelector('#play').classList.contains('playing'))
  assert.equal(await time.inputValue(),'15')
  assert.equal(await play.getAttribute('aria-label'),'Play')
  await page.locator('#restart').click()
  assert.equal(await time.inputValue(),'0')
  const fullscreen = page.locator('#fullscreen')
  if (await page.evaluate(()=>document.fullscreenEnabled)) {
    await page.evaluate(()=>document.addEventListener('fullscreenerror',()=>window.fullscreenDenied=true,{once:true}))
    await fullscreen.click()
    await page.waitForFunction(()=>document.fullscreenElement || document.querySelector('#fullscreen').hidden)
    if (await fullscreen.isVisible()) {
      await fullscreen.click()
      await page.waitForFunction(()=>!document.fullscreenElement)
      run.fullscreen='passed'
    } else {
      await page.waitForFunction(()=>window.fullscreenDenied)
      run.fullscreen='denied'
    }
  } else {
    assert(await fullscreen.isHidden())
    run.fullscreen='unsupported'
  }
  console.log(label,'fullscreen:',run.fullscreen)
  if (benchmark) {
    run.performance = await page.evaluate(async()=>{
      const stamps=[]
      const toggle=document.querySelector('#play')
      const read=()=>new Promise(resolve=>requestAnimationFrame(resolve))
      toggle.click()
      while (toggle.classList.contains('playing')) stamps.push(await read())
      const diffs=stamps.slice(1).map((n,i)=>n-stamps[i]).sort((a,b)=>a-b)
      const elapsed=stamps.at(-1)-stamps[0]
      return {frames:diffs.length,elapsedMs:elapsed,meanFps:1000*diffs.length/elapsed,
        medianMs:diffs[Math.floor(.5*diffs.length)],p95Ms:diffs[Math.floor(.95*diffs.length)],maxMs:diffs.at(-1)}
    })
    console.log(run.performance)
  }
  assert.deepEqual(errors,[])
  run.interactions='pass'
  await page.close()
}

try {
  await check(player,'Desktop',1440,900,true)
  await check(player,'Mobile',390,844,false)
  const base='/simready-glb-tools/'
  server=await preview({base,preview:{host:'127.0.0.1',port:0,strictPort:true}})
  const url='http://127.0.0.1:'+server.httpServer.address().port+base
  await check(url,'Vite',1280,800,false)
  await check(url,'Vite',320,568,false)
  writeFileSync('../output/preview-measurements.json',JSON.stringify(results,null,2)+'\n')
  console.log('All player checks passed')
} finally {
  if (server) await server.close()
  await browser.close()
}
