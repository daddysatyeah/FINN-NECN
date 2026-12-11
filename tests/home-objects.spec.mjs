import { test, expect } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'

const output = 'test-results/home-objects'
test.beforeAll(async () => { await mkdir(output, { recursive: true }) })

for (const [width, height] of [[1440,900],[1920,1080],[1366,768],[1280,800],[1024,768],[768,1024],[390,844],[360,800]]) {
  test(`floating composition ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(() => localStorage.setItem('finn:opening-seen','1'))
    await page.goto('/')
    await expect(page.locator('.home-object img')).toHaveCount(6)
    await expect.poll(() => page.locator('.home-object img').evaluateAll(nodes => nodes.every(n => n.complete && n.naturalWidth > 0))).toBe(true)
    await expect(page.locator('html')).toHaveCSS('background-color','rgb(255, 255, 255)')
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await expect(page.locator('.opening:not(.brand-reveal)')).toHaveCount(0)
    await expect.poll(() => page.locator('.home-object').evaluateAll(nodes => nodes.every(n =>
      getComputedStyle(n).visibility === 'hidden' || getComputedStyle(n).display === 'none' || Number(getComputedStyle(n).opacity) > .99))).toBe(true)
    const visible = await page.locator('.home-object').evaluateAll(nodes => nodes.filter(n => getComputedStyle(n).visibility === 'visible' && getComputedStyle(n).display !== 'none').length)
    if (width >= 1280) expect(visible).toBe(6)
    await page.screenshot({ path: `${output}/${width}x${height}.png`, fullPage:true })
  })
}

test('curtain, entry, magnet, return, internal navigation and reduced motion', async ({ page }) => {
  await page.setViewportSize({ width:1440,height:900 })
  await page.goto('/')
  await expect(page.locator('.opening')).toBeVisible()
  await expect(page.locator('.home-object')).toHaveCount(6)
  expect(Number(await page.locator('.object-airpods').evaluate(n=>getComputedStyle(n).opacity))).toBeLessThan(1)
  await expect(page.locator('.opening')).toHaveCount(0)
  await expect.poll(()=>page.locator('.object-airpods').evaluate(n=>Number(getComputedStyle(n).opacity))).toBe(1)
  const face=page.locator('.object-airpods .home-object-motion')
  const box=await page.locator('.object-airpods').boundingBox()
  const x=box.x+box.width/2+130,y=box.y+box.height/2
  await page.mouse.move(x,y)
  await expect.poll(()=>face.evaluate(n=>new DOMMatrixReadOnly(getComputedStyle(n).transform).m41)).toBeGreaterThan(32)
  const hit=await page.evaluate(({x,y})=>!!document.elementFromPoint(x,y)?.closest('.home-object'),{x,y})
  expect(hit).toBe(false)
  await page.mouse.move(720,10)
  await expect.poll(()=>face.evaluate(n=>Math.abs(new DOMMatrixReadOnly(getComputedStyle(n).transform).m41))).toBeLessThan(4)
  await page.getByRole('main').getByRole('link',{name:'Lost',exact:true}).click()
  await page.goBack()
  await expect(page.locator('.object-airpods')).toHaveCSS('opacity','1')
  await expect(page.locator('.opening')).toHaveCount(0)
  await page.emulateMedia({ reducedMotion:'reduce' })
  await page.mouse.move(x,y)
  await expect.poll(()=>face.evaluate(n=>new DOMMatrixReadOnly(getComputedStyle(n).transform).m41)).toBe(0)
})

test('touch floats without cursor attraction and never intercepts navigation', async ({ browser }) => {
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,recordVideo:{dir:output,size:{width:390,height:844}}})
  try {
    const page=await context.newPage()
    await page.goto('http://127.0.0.1:4173/')
    await expect(page.locator('.home-object')).toHaveCount(6)
    await expect(page.locator('.opening')).toHaveCount(0)
    await page.getByRole('main').getByRole('link',{name:'Found',exact:true}).tap()
    await expect(page).toHaveURL(/\/found$/)
  } finally {await context.close()}
})

test('record fresh startup, hard reload and all six cursor interactions',async({browser})=>{
  test.setTimeout(90_000)
  const context=await browser.newContext({viewport:{width:1440,height:900},recordVideo:{dir:output,size:{width:1440,height:900}}})
  let recording
  try{
    const page=await context.newPage()
    recording=page.video()
    await page.addInitScript(()=>{
      window.floatingMetrics={cls:0,frames:[],entrances:{}}
      new PerformanceObserver(list=>list.getEntries().forEach(e=>{if(!e.hadRecentInput)window.floatingMetrics.cls+=e.value})).observe({type:'layout-shift',buffered:true})
      let previous
      function tick(now){
        if(previous)window.floatingMetrics.frames.push(now-previous)
        previous=now
        for(const node of document.querySelectorAll('.home-object')){
          const opacity=Number(node.style.opacity)
          const id=node.classList[1]
          if(opacity>0 && !window.floatingMetrics.entrances[id])window.floatingMetrics.entrances[id]={start:now}
          const entry=window.floatingMetrics.entrances[id]
          if(entry && opacity===1 && entry.end===undefined)entry.end=now
        }
        requestAnimationFrame(tick)
      }requestAnimationFrame(tick)
    })
    await page.goto('http://127.0.0.1:4173/')
    await expect(page.locator('.opening')).toBeVisible()
    await expect(page.locator('.opening span')).toHaveCSS('opacity', '1')
    await page.screenshot({path:`${output}/curtain-wordmark.png`})
    await expect(page.locator('.opening')).toHaveCount(0)
    await expect.poll(()=>page.locator('.object-airpods').evaluate(n=>Number(getComputedStyle(n).opacity))).toBe(1)
    const session = await context.newCDPSession(page)
    await session.send('Network.setCacheDisabled',{cacheDisabled:true})
    await session.send('Page.reload',{ignoreCache:true})
    await expect(page.locator('.opening')).toBeVisible()
    await expect(page.locator('.opening')).toHaveCount(0)
    await expect.poll(()=>page.locator('.object-airpods').evaluate(n=>Number(getComputedStyle(n).opacity))).toBe(1)
    for(const id of ['airpods','headphones','calculator','phone','watch','bottle']){
      const box=await page.locator(`.object-${id}`).boundingBox()
      const direction=['airpods','headphones','calculator'].includes(id)?1:-1
      await page.mouse.move(box.x+box.width/2+direction*125,box.y+box.height/2,{steps:14})
      await page.waitForTimeout(500)
      await page.mouse.move(720,750,{steps:14})
      await page.waitForTimeout(400)
    }
    const result=await page.evaluate(()=>{const f=window.floatingMetrics.frames.sort((a,b)=>a-b);return{cls:window.floatingMetrics.cls,frameP95:f[Math.floor(f.length*.95)],frames:f.length,entrances:window.floatingMetrics.entrances}})
    expect(result.cls).toBe(0)
    expect(Object.keys(result.entrances)).toHaveLength(6)
    for(const entry of Object.values(result.entrances)){
      expect(entry.end-entry.start).toBeGreaterThanOrEqual(600)
      expect(entry.end-entry.start).toBeLessThanOrEqual(800)
    }
    await writeFile(`${output}/performance.json`,JSON.stringify(result,null,2))
  }finally{await context.close();if(recording)await recording.saveAs(`${output}/complete-opening-and-interaction.webm`)}
})
