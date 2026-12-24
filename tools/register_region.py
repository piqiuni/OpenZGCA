"""Local review overlays. Inputs: overview, mall, C, D screenshots in that order."""
import json, subprocess, sys
from pathlib import Path
import cv2 as cv
import numpy as np

out=Path('.local/registration')
out.mkdir(parents=True,exist_ok=True)
images=[cv.imdecode(np.fromfile(f,np.uint8),1) for f in sys.argv[1:]]
assert len(images)==4
cv.setRNGSeed(42)
features=[cv.SIFT_create().detectAndCompute(cv.cvtColor(im,cv.COLOR_BGR2GRAY),None) for im in images]
def align(i,j):
    (ka,a),(kb,b)=features[i],features[j]
    pairs=[m for m,n in cv.BFMatcher().knnMatch(a,b,k=2) if m.distance<.76*n.distance]
    x=np.float32([ka[m.queryIdx].pt for m in pairs])
    y=np.float32([kb[m.trainIdx].pt for m in pairs])
    mat,mask=cv.estimateAffinePartial2D(x,y,ransacReprojThreshold=2)
    err=np.linalg.norm(x@mat[:,:2].T+mat[:,2]-y,axis=1)
    print(i+1,j+1,int(mask.sum()),np.median(err[mask.ravel()>0]),mat)
    assert mask.sum()>15
    return np.vstack([mat,[0,0,1]])
def project(m,p):
    return np.asarray(p)@m[:2,:2].T+m[:2,2]
maps=[np.eye(3)]+[align(i,0) for i in range(1,4)]
for i in [1,3]:
    delta=project(maps[i],[[400,550]])-project(maps[2]@align(i,2),[[400,550]])
    print('closure',delta)
spaces=json.loads(subprocess.check_output(['node','--input-type=module','-e',
    "import {seedSpaces} from './server/space-seed.js';console.log(JSON.stringify(seedSpaces.filter(s=>!s.indoor&&s.polygon)))"]))
plans={s['id']:s['polygon'] for s in spaces}
def fit(src,dst):
    m,_=cv.estimateAffinePartial2D(np.float64(src),np.float64(dst),ransacReprojThreshold=1000)
    return np.vstack([m,[0,0,1]])
model=maps[2]@fit(plans['c8'],[[191,1004],[205,871],[270,877],[256,1011]])
def render(m):
    for i,(im,h) in enumerate(zip(images,maps)):
        pic=im.copy()
        for key,p in plans.items():
            if key in ['shop','gardens','plaza']:continue
            pts=np.rint(project(np.linalg.inv(h)@m,p)).astype('int32')
            cv.polylines(pic,[pts],True,(255,240,0),1 if i==0 else 2,cv.LINE_AA)
            xy=pts.mean(0).astype(int)
            if i:
                for col,w in [((0,0,0),4),((255,255,255),1)]:
                    cv.putText(pic,key.upper(),xy,0,.55,col,w,cv.LINE_AA)
        cv.imwrite(str(out/f'overlay-{i+1}.jpg'),pic)
        if i==2:print([(k,project(np.linalg.inv(h)@m,v).mean(0).round().tolist()) for k,v in plans.items()])
render(model)
