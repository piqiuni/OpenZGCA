// Synchronous entry for printing and offline model tools.
import {campusSteps} from './siteCore.js'
import {campusDetailSteps} from './siteDetails.js'
import {seminar} from './seminar.js'

export {campusSteps,bridge,stairs,wind} from './siteCore.js'
export {campusDetailSteps} from './siteDetails.js'
export function campus(){for(const step of [...campusSteps,...campusDetailSteps])step();seminar()}
