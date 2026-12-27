import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
import { existsSync } from 'node:fs'

export const player = pathToFileURL('../output/First-Light.html').href

export async function launch() {
  const channel = process.env.SIMREADY_BROWSER || (existsSync(chromium.executablePath()) ? 'chromium' : 'chrome')
  return chromium.launch({channel, headless: true, args: ['--enable-gpu',...(process.platform==='darwin' ? ['--use-angle=metal'] : []),'--disable-background-networking']})
}

export async function openFilm(browser, url, width=1440, height=900) {
  const page = await browser.newPage({viewport:{width,height}})
  const errors = [], warnings = []
  page.on('console', message => {
    if (['warning','error'].includes(message.type())) {
      const text = message.text().slice(0,3000)
      console.error(text)
      if (message.type()==='error') errors.push(text)
      else warnings.push(text)
    }
  })
  page.on('pageerror', error => { console.error(error.message); errors.push(error.message) })
  await page.route(/^https?:/, route => {
    const request = new URL(route.request().url())
    if (request.hostname==='127.0.0.1') return route.continue()
    errors.push('Unexpected external request to '+request.hostname)
    return route.abort()
  })
  if (url.startsWith('file:')) await page.context().setOffline(true)
  await page.goto(url)
  await page.waitForFunction(()=>window.film!==undefined,null,{timeout:30000})
  const details = await page.evaluate(()=>({gpu:window.film.gpu, readyMs:window.film.readyMs, size:window.film.size}))
  console.log(details)
  if (errors.length) throw Error(errors.join('\n'))
  return {page,details,errors,warnings}
}

export async function frame(page, index, samples) {
  const png = await page.evaluate(([i,n])=>{
    window.film.frame(i,n)
    return document.querySelector('canvas').toDataURL('image/png').split(',')[1]
  },[index,samples])
  return Buffer.from(png,'base64')
}
