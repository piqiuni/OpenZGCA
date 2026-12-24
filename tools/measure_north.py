"""Measure northern feature pixels from four user screenshots into campus-local metres."""
import glob, json, subprocess, sys
from pathlib import Path
import cv2 as cv
import numpy as np

attachments=Path.home()/'.paseo/paseo-attachments'
prefixes=['5f18c14a','2e99a439','a436f531','0edeff2a']
files=[glob.glob(str(attachments/(prefix+'*.png')))[0] for prefix in prefixes]
images=[cv.imdecode(np.fromfile(f,np.uint8),cv.IMREAD_COLOR) for f in files]
features=[cv.SIFT_create().detectAndCompute(cv.cvtColor(im,cv.COLOR_BGR2GRAY),None) for im in images]
def align(source,target):
    (ka,a),(kb,b)=features[source],features[target]
    pairs=[m for m,n in cv.BFMatcher().knnMatch(a,b,k=2) if m.distance<.76*n.distance]
    x=np.float32([ka[m.queryIdx].pt for m in pairs])
    y=np.float32([kb[m.trainIdx].pt for m in pairs])
    matrix,mask=cv.estimateAffinePartial2D(x,y,ransacReprojThreshold=2)
    errors=np.linalg.norm(x@matrix[:,:2].T+matrix[:,2]-y,axis=1)
    print(f'image {source+1}->{target+1}: {int(mask.sum())} tie points, {np.median(errors[mask.ravel()>0]):.2f}px median residual')
    return np.vstack([matrix,[0,0,1]])

to_overview=align(2,0)
seed=json.loads(subprocess.check_output([
    'node','--input-type=module','-e',
    "import{seedSpaces}from'./server/space-seed.js';console.log(JSON.stringify(seedSpaces.find(s=>s.id==='c8').polygon))"
]))
source=np.asarray(seed,dtype=float)
image3=np.asarray([[191,1004],[205,871],[270,877],[256,1011]],dtype=float)
fit,_=cv.estimateAffinePartial2D(source,image3)
model_to_image=to_overview@np.vstack([fit,[0,0,1]])
inverse=np.linalg.inv(model_to_image)
predicted=np.c_[source,np.ones(len(source))]@fit.T
control_error=np.linalg.norm(predicted[:,:2]-image3,axis=1)
print('C8 visual-control residuals (px):',np.round(control_error,2).tolist())
print('map scale:',round(np.linalg.norm(model_to_image[:2,0]),4),'px/m; nominal:',round(1/np.linalg.norm(model_to_image[:2,0]),3),'m/px')

features_px={
 'north_river_visible_area': [[187,12],[309,8],[455,10],[598,12],[702,20],[781,58],[804,103],[748,133],[691,155],[632,163],[573,155],[513,144],[454,128],[397,114],[337,90],[278,63],[224,37]],
 'north_main_complex': [[247,278],[256,260],[292,254],[335,254],[382,254],[423,253],[476,251],[531,252],[572,259],[591,269],[592,285],[565,295],[514,299],[463,303],[412,309],[362,314],[317,321],[279,320],[257,309]],
 'north_west_block_1': [[227,218],[259,215],[276,225],[269,246],[237,251],[226,240]],
 'north_west_block_2': [[276,226],[313,228],[335,240],[331,260],[302,266],[279,252]],
 'north_west_block_3': [[221,258],[250,253],[265,270],[259,292],[232,300],[220,282]],
 'north_east_utility': [[684,232],[748,233],[759,244],[757,268],[690,273],[682,258]],
 'north_wetland_and_forest': [[242,348],[295,337],[364,339],[430,333],[496,323],[562,321],[612,316],[678,322],[758,319],[790,350],[784,509],[720,537],[638,520],[583,493],[520,465],[457,449],[405,426],[348,409],[291,388],[250,368]],
 'north_expressway_corridor': [[188,548],[294,544],[405,542],[520,544],[642,546],[786,544],[806,592],[676,596],[550,590],[427,589],[307,590],[187,591]],
}
region_px=[[186,12],[320,8],[480,10],[650,12],[749,36],[797,77],[800,150],[790,256],[808,280],[801,480],[807,635],[795,825],[810,1018],[800,1178],[814,1320],[785,1389],[665,1431],[510,1474],[340,1505],[165,1515],[13,1504],[2,1464],[20,1372],[70,1250],[118,1138],[161,1022],[186,900],[191,740],[190,582],[190,430],[196,275],[186,120]]
def transform(points):
    return (np.c_[np.asarray(points,dtype=float),np.ones(len(points))]@inverse.T)[:,:2]
def area(points):
    x,y=np.asarray(points).T
    return abs(np.dot(x,np.roll(y,1))-np.dot(y,np.roll(x,1)))/2
measured={}
canvas=images[0].copy()
for name,pixels in features_px.items():
    world=transform(pixels)
    measured[name]={'overview_pixels':pixels,'campus_xz_m':np.round(world,2).tolist(),
                    'center_xz_m':np.round(world.mean(axis=0),2).tolist(),
                    'area_m2_estimate':round(area(world),1),'confidence':'visual-estimate'}
    pts=np.asarray(pixels,dtype=np.int32)
    cv.polylines(canvas,[pts],True,(255,230,0),2,cv.LINE_AA)
    center=pts.mean(axis=0).astype(int)
    label=name.replace('north_','N-').replace('_',' ')
    cv.putText(canvas,label,tuple(center),cv.FONT_HERSHEY_SIMPLEX,.46,(0,0,0),3,cv.LINE_AA)
    cv.putText(canvas,label,tuple(center),cv.FONT_HERSHEY_SIMPLEX,.46,(255,255,255),1,cv.LINE_AA)
    print(name,'px bbox',np.asarray(pixels).min(0).tolist(),np.asarray(pixels).max(0).tolist(),
          'center XZ',measured[name]['center_xz_m'],'area~',measured[name]['area_m2_estimate'])
out=Path('.local/registration')
out.mkdir(exist_ok=True)
cv.imwrite(str(out/'north-pixel-footprints.jpg'),canvas)
region_world=np.round(transform(region_px),2).tolist()
outline=np.asarray(region_px,dtype=np.int32)
cv.polylines(canvas,[outline],True,(0,80,255),3,cv.LINE_AA)
cv.imwrite(str(out/'north-pixel-footprints.jpg'),canvas)
(out/'north-pixel-measurements.json').write_text(json.dumps({
    'source':'user Google Maps screenshots; overview image 1 and C8 control polygon from image 3',
    'transform_model_to_overview':model_to_image.tolist(),
    'nominal_metres_per_pixel':1/np.linalg.norm(model_to_image[:2,0]),
    'c8_control_residual_px':control_error.tolist(),
    'red_boundary_overview_pixels':region_px,
    'red_boundary_campus_xz_m':region_world,
    'features':measured},indent=2),encoding='utf8')
