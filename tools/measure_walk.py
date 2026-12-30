"""Compare cold gate entry and steady movement on the same Chrome viewport."""
from playwright.sync_api import sync_playwright
import sys

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
    page = browser.new_page(viewport={'width': 1600,'height': 960})
    page.on('pageerror',lambda e: print(e))
    page.add_init_script('''
      new MutationObserver(()=>{
        if(document.body?.classList.contains('campus-walking') && !window.entered)
          window.entered=performance.now()
      }).observe(document,{attributes:true,subtree:true,attributeFilter:['class']})
    ''')
    page.goto(sys.argv[1]+'#campus/gate?walk=1',wait_until='domcontentloaded')
    page.wait_for_selector('body.campus-walking',timeout=45000)
    page.evaluate('''async()=>{
      const mod=path=>import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path).name)
      window.terrain=await (await mod('/src/view/explorer.js')).ensureCampus()
      window.rr=(await mod('/src/view/renderer.js')).getRenderer()
    }''')
    page.wait_for_function('terrain.scene.environment && terrain.source.children.some(m=>m.userData.kind==="pave" && m.material.normalMap?.image)',timeout=45000)
    print(page.evaluate('''()=>({entry_ms:Math.round(entered),materials_ms:Math.round(performance.now()),
      district:terrain.fullDistrictReady,meshes:terrain.source.children.length,
      heavy:terrain.source.children.filter(m=>m.geometry?.index?.count>90000).map(m=>[m.userData.group,m.userData.kind,m.geometry.index.count/3])})'''),flush=True)
    page.wait_for_timeout(1000)
    page.keyboard.down('w')
    print(page.evaluate('''()=>new Promise(resolve=>{
      const times=[],samples=[]; let triangles=0
      const draw=rr.render
      rr.render=function(...args){draw.apply(this,args);triangles+=rr.info.render.triangles}
      function frame(t){
        if(times.length) samples.push(t-times.at(-1))
        times.push(t)
        if(t-times[0]<4000) return requestAnimationFrame(frame)
        samples.sort((a,b)=>a-b)
        rr.render=draw
        resolve({fps:1000*samples.length/(t-times[0]),p95_ms:samples[Math.floor(samples.length*.95)],
          max_ms:samples.at(-1),triangles_per_frame:Math.round(triangles/samples.length),width:rr.domElement.width})
      }
      requestAnimationFrame(frame)
    })'''),flush=True)
    browser.close()
