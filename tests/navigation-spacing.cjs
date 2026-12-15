const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('@playwright/test');

const sizes = [[1440,900],[1280,800],[1079,740],[1032,740],[1001,800],[1000,800],
  [768,900],[681,800],[680,800],[390,844],[320,640]];
const locales = ['zh','en','id','hi'];
const assets = path.resolve('dist/assets');
const before = execFileSync('git', ['show', '37234e6:dist/index.html']);
const root = path.resolve('tests/navigation-spacing');
const remote = process.env.EZPZ_NAV_URL;
const mode = process.env.EZPZ_NAV_MODE || 'after';

function measure() {
  const rect = node => {
    const { x, y, width, height, right } = node.getBoundingClientRect();
    return { x, y, width, height, right };
  };
  const nav = document.querySelector('.screen-nav');
  const buttons = [...nav.querySelectorAll('button')].map(button => {
    const style = getComputedStyle(button);
    const icon = button.querySelector('svg');
    const label = button.querySelector('span');
    const glyph = getComputedStyle(icon).display === 'none' ? null : rect(icon);
    const text = rect(label);
    return { title: label.textContent, slide:button.dataset.slide,
      iconGap:glyph ? text.x-glyph.right : null,
      actualInsets:[(glyph||text).x-rect(button).x,rect(button).right-text.right],
      minWidth:parseFloat(style.minWidth)||0, active:button.classList.contains('active'), box: rect(button), icon: glyph, text,
      inlineWidth: button.style.width, inlineMinWidth: button.style.minWidth,
      padding: [parseFloat(style.paddingLeft), parseFloat(style.paddingRight)],
      whitespace: style.whiteSpace, overflows: label.scrollWidth > label.clientWidth + 1 ||
        text.right > rect(button).right + 0.1 || (glyph||text).x < rect(button).x - 0.1 || text.height>rect(button).height };
  });
  const gaps = buttons.slice(1).map((button, i) => ({
    boxes: button.box.x - buttons[i].box.right,
    content: (button.icon || button.text).x - buttons[i].text.right,
  }));
  const header = [...document.querySelectorAll('.desktop-nav a,.header-tools a,.header-tools select,.header-tools button')]
    .filter(el => el.getClientRects().length).map(el => ({box: rect(el), text: (el.selectedOptions?.[0]||el).textContent.trim(), class:el.className,
      inlineWidth: el.style.width, inlineMinWidth: el.style.minWidth, overflow: el.scrollWidth > el.clientWidth+2}));
  const offset=(buttons[0].box.x+buttons.at(-1).box.right-innerWidth)/2;
  return { offset, box: rect(nav), viewport: innerWidth, scrollWidth: nav.scrollWidth, visibleWidth: nav.clientWidth,
    scrollLeft: nav.scrollLeft, buttons, gaps, header };
}

const round = x => Math.round(x * 100) / 100;
const close = (a,b) => Math.abs(a-b) < 1.1;

async function run(browser, url, lang) {
  const context = await browser.newContext({ hasTouch:true, reducedMotion: 'reduce', serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const wait = () => page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const link = new URL(url);
  link.searchParams.set('lang',lang);
  link.hash='/home';
  const response=await page.goto(link.href,{waitUntil:'domcontentloaded',timeout:60000});
  if(remote?.startsWith('https:')){
    assert.equal(response.status(),200);
    assert.deepEqual(await response.body(),fs.readFileSync('dist/index.html'));
  }
  const consent = page.locator('[data-action=cookie-reject]');
  await consent.click();
  if(!remote)await page.reload({waitUntil:'domcontentloaded'});
  const cdp=await context.newCDPSession(page);
  async function swipe(nav){
    const x=nav.box.right-37, y=nav.box.y+20;
    for(let n=0;n<=10;n++){
      await cdp.send('Input.dispatchTouchEvent',{type:n?'touchMove':'touchStart',touchPoints:[{x:x-18*n,y}]});
      await page.waitForTimeout(17);
    }
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await page.waitForFunction(()=>document.querySelector('.screen-nav').scrollLeft>0,null,{timeout:2200});
    await page.waitForTimeout(350);
  }
  const matrix = [];
  for (const [width,height] of sizes) {
    await page.setViewportSize({width,height});
    await page.locator('.screen-nav button').first().click();
    await wait();
    await page.selectOption('#language',locales[(locales.indexOf(lang)+1)%locales.length]);
    await wait();
    await page.selectOption('#language',lang);
    await wait();
    await page.waitForFunction(()=>['.brand img','#hello picture img'].every(s=>document.querySelector(s)?.naturalWidth>0));
    const baseline = await page.evaluate(measure);
    assert.equal(baseline.buttons.length,6);
    const report = {lang,width,height,...baseline};
    if((lang==='zh' && [390,1079,680].includes(width) || lang==='id' && [681,320].includes(width)) && mode!=='offline'){
      await page.screenshot({path:path.join(root,mode+'-'+width+'-'+lang+'.png')});
    }
    if (mode !== 'before') {
      assert.ok(baseline.header.every((h,i)=> h.box.right<=width && h.box.x>=(baseline.header[i-1]?.box.right||0)),lang+' header bounds '+width);
      assert.ok(baseline.buttons.every((b,i)=>b.slide===String(i)&&close(...b.actualInsets)&&
        close(b.box.width,Math.max(b.minWidth,b.padding[0]*2+b.text.width+(b.icon?b.icon.width+7:0)))),lang+' natural size '+width);
      if(baseline.scrollWidth<=baseline.visibleWidth)assert.ok(close(baseline.offset,0),lang+' group centered '+width);
      assert.ok(close(baseline.box.x + baseline.box.width / 2,width/2), lang+' centered '+width);
      assert.ok(!baseline.buttons.some(b=>b.inlineWidth||b.inlineMinWidth||b.overflows),lang+' button widths '+width);
      assert.ok(baseline.header.every(b=>!b.inlineWidth&&!b.inlineMinWidth&&!b.overflow),lang+' header '+width);
      assert.ok(baseline.buttons.every(b=>close(b.padding[0],b.padding[1])),lang+' padding '+width);
      assert.ok(baseline.gaps.every(g=>close(g.boxes,baseline.gaps[0].boxes)),lang+' gap '+width);
      if(width>680){
        assert.ok(baseline.scrollWidth <= baseline.visibleWidth+1,lang+' desktop overflow '+width);
        const gaps=baseline.buttons.filter(b=>b.icon).map(b=>b.text.x-b.icon.right);
        assert.ok(gaps.every(g=>close(g,gaps[0])),lang+' icon gap '+width);
        assert.ok(baseline.gaps.every(g=>close(g.content,baseline.gaps[0].content)),lang+' content gap '+width);
      } else {
        assert.ok(baseline.buttons.every(b=>b.box.width>=89&&b.box.height>=37),lang+' mobile target '+width);
      }
    }
    if(width<=680 && baseline.scrollWidth>baseline.visibleWidth+2){
      await swipe(baseline);
      report.swipe=true;
    }
    for(let i=0;i<6;i++){
      const button=page.locator('.screen-nav button').nth(i);
      if(width<=680)await button.tap();else await button.click();
      await wait();
      assert.equal(await page.locator('.home-stage').getAttribute('data-screen'),String(i));
      const selected=await page.evaluate(measure);
      assert.ok(selected.buttons[i].active);
      if(mode!=='before')assert.ok(selected.buttons.every((b,j)=>close(b.box.width,baseline.buttons[j].box.width) && close(b.box.y,baseline.buttons[j].box.y) &&
        close(b.box.x+selected.scrollLeft,baseline.buttons[j].box.x+baseline.scrollLeft)),lang+' position jump '+width);
      if(width<=680&&i===5&&selected.scrollWidth>selected.visibleWidth+1)assert.ok(selected.scrollLeft>0);
    }
    matrix.push(report);
  }
  assert.deepEqual(errors,[]);
  await context.close();
  return matrix;
}

(async()=>{
  fs.mkdirSync(root,{recursive:true});
  const server=http.createServer((req,res)=>{
    const pathname=new URL(req.url,'http://localhost').pathname;
    if(pathname==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(mode==='before'?before:fs.readFileSync('dist/index.html'));}
    const file=path.join(assets,path.basename(pathname));
    if(pathname.startsWith('/assets/')&&fs.existsSync(file)){res.setHeader('Content-Type',({'.svg':'image/svg+xml','.ttf':'font/ttf','.png':'image/png'})[path.extname(file)]);return fs.createReadStream(file).pipe(res);}
    res.writeHead(404).end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({channel:'chrome'});
  try{
    const reports=await Promise.all(locales.map(lang=>run(browser,remote||'http://127.0.0.1:'+server.address().port+'/',lang)));
    fs.writeFileSync(path.join(root,mode+'.json'),JSON.stringify(reports.flat(),(_,x)=>typeof x==='number'?round(x):x,2));
    console.log(mode,reports.flat().length,'viewport/language combinations');
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
