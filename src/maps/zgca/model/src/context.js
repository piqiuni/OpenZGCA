import {districtSteps, vehicle} from './contextCore.js'
import {deferredDistrictSteps as loadSteps} from './contextDeferred.js'

export {districtSteps}
export function deferredDistrictSteps(){
 return loadSteps(vehicle)
}
export function district(raw=false){
 for(const step of districtSteps(raw))step()
 if(!raw)for(const step of deferredDistrictSteps())step()
}
