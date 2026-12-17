"""Render the studio catalogue from the same Three.js meshes as the editor."""
from base64 import b64decode
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
    page = browser.new_page()
    page.route('**/catalog-preview', lambda route: route.fulfill(content_type='text/html',body='<html></html>'))
    page.goto('http://127.0.0.1:4188/catalog-preview')
    data = page.evaluate(r"""async () => {
      const {catalog} = await import('/src/desk-config.js')
      const {makeObject} = await import('/src/desk-objects.js')
      const source = await (await fetch('/src/desk-objects.js')).text()
      const T = await import(source.split('"')[1])
      const r = new T.WebGLRenderer({antialias:true,alpha:true})
      const s = new T.Scene(), size = 192
      r.setSize(size,size)
      const sheet = document.createElement('canvas')
      sheet.width = sheet.height = size*6
      const sun = new T.DirectionalLight(0xfff6e6,2.35)
      sun.position.set(-3,5,4)
      s.add(sun,new T.HemisphereLight(0xffffff,0xced6e4,1.8))
      catalog.forEach(({type,color},i)=>{
        const obj = makeObject(type,color)
        const center = new T.Box3().setFromObject(obj).getCenter(new T.Vector3())
        obj.position.sub(center)
        s.add(obj)
        const c = new T.OrthographicCamera(-1,1,1,-1,.001,10)
        c.position.set(.55,.62,1)
        c.lookAt(0,0,0)
        c.updateMatrixWorld()
        obj.updateMatrixWorld()
        const b = new T.Box3(), v = new T.Vector3()
        for (const mesh of obj.children) {
          const p = mesh.geometry.attributes.position
          for(let j=0;j<p.count;j++) b.expandByPoint(v.fromBufferAttribute(p,j).applyMatrix4(mesh.matrixWorld).applyMatrix4(c.matrixWorldInverse))
        }
        const shift = b.getCenter(v)
        shift.z=0
        c.position.add(shift.applyQuaternion(c.quaternion))
        c.zoom = 1.72/Math.max(b.max.x-b.min.x,b.max.y-b.min.y)
        c.updateProjectionMatrix()
        r.render(s,c)
        sheet.getContext('2d').drawImage(r.domElement,i%6*size,Math.floor(i/6)*size)
        s.remove(obj)
      })
      return sheet.toDataURL('image/webp',.95).split(',')[1]
    }""")
    Path('src/desk-catalog.webp').write_bytes(b64decode(data))
    browser.close()
