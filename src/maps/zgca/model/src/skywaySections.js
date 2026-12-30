// Both zones register spans before the detailed skyway is built.
export const edges=[],flights=[]
export const collectDeck=(a,b,w,y,track)=>edges.push({a,b,w,y,track})
export const collectFlight=(a,b,w,y,h)=>flights.push({a,b,w,y,h})
