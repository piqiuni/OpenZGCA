// Exterior model reference, in metres. The last value is the roof line.
export const courtLevels = [0,4.65,9.32,13.92,18.52]
export const levelBase = (building,n) => (['c5','c7','c8'].includes(building) ? courtLevels[n] : undefined) ?? n*3.5
export const elevationOf = item => item.elevation ?? levelBase(item.parentId,(item.level ?? 1)-1)
