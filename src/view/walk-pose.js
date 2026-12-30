import { Quaternion, Vector3, MathUtils } from 'three'

// These rigs point local +Y down each limb. The source clips extend the
// fingers away from the palm, and hold the elbow in front even at rest.
export function refineClips(clips) {
  const q = new Quaternion(), offset = new Quaternion()
  const x = new Vector3(1, 0, 0), y = new Vector3(0, 1, 0), z = new Vector3(0, 0, 1)
  const curl = {
    index: [.32, .41, .32], middle: [.45, .66, .45],
    ring: [.61, .81, .52], pinky: [.72, .96, .61], thumb: [.12, .18, .25],
  }
  for (const clip of clips) {
    const walking = clip.name === 'walk'
    for (const track of clip.tracks) {
      const match = /^(\w+?)(?:_0([1-3]))?_([LR])\.quaternion$/.exec(track.name)
      if (!match) continue
      const [, joint, digit, side] = match
      if (!curl[joint] && !['forearm', 'upperarm', 'hand'].includes(joint)) continue
      const sign = side === 'L' ? 1 : -1
      for (let i = 0; i < track.times.length; ++i) {
        const swing = -sign * Math.cos(track.times[i] * Math.PI * 2 / clip.duration)
        q.fromArray(track.values, 4 * i)
        if (curl[joint]) {
          q.multiply(offset.setFromAxisAngle(x, -curl[joint][digit - 1]))
        } else if (joint === 'upperarm') {
          q.multiply(offset.setFromAxisAngle(x, walking ? -.19 + swing * .064 : -.22))
        } else if (joint === 'forearm') {
          q.multiply(offset.setFromAxisAngle(x, walking ? -.23 + swing * .085 : -.25))
          q.multiply(offset.setFromAxisAngle(y, sign * .19))
        } else {
          q.multiply(offset.setFromAxisAngle(z, -sign * .09))
          q.multiply(offset.setFromAxisAngle(x, walking ? -.1 + swing * .08 : -.085))
        }
        q.normalize().toArray(track.values, 4 * i)
      }
    }
  }
}

export function makeGaze(scene, name) {
  const head = scene.getObjectByName('head'), neck = scene.getObjectByName('neck')
  const headPose = head.quaternion.clone(), neckPose = neck.quaternion.clone()
  let elapsed = name === 'walker' ? .2 : name === 'hiker' ? 2.8 : 5.1
  let yaw = 0, pitch = 0, attention = 0, nearby = false
  return {
    restore() {
      head.quaternion.copy(headPose)
      neck.quaternion.copy(neckPose)
    },
    look(dt, dx, dz, heading, turn, eyeHeight) {
      headPose.copy(head.quaternion)
      neckPose.copy(neck.quaternion)
      elapsed += dt
      const distance = Math.hypot(dx, dz)
      const angle = Math.atan2(dx * Math.cos(heading) - dz * Math.sin(heading),
        dx * Math.sin(heading) + dz * Math.cos(heading))
      if (!nearby && distance < 4.8 && Math.abs(angle) < 1.42 && Math.abs(eyeHeight - 1.6) < .9) {
        nearby = true
        attention = 1.24
      }
      if (distance > 6) nearby = false
      attention = Math.max(0, attention - dt)
      const glance = MathUtils.smoothstep(attention, 0, .55) * (1 - MathUtils.smoothstep(Math.abs(angle), 1.2, 1.8))
      const scan = .11 * Math.sin(elapsed * .92) + .055 * Math.sin(elapsed * 2.06)
      const target = MathUtils.lerp(scan, MathUtils.clamp(angle, -.72, .72), glance)
      yaw = MathUtils.damp(yaw, target + .43 * Math.sin(turn * Math.PI), 6.5, dt)
      pitch = MathUtils.damp(pitch, .095 + .031 * Math.sin(elapsed * 1.7) - glance * .086, 5, dt)
      neck.rotateY(yaw * .33)
      head.rotateY(yaw * .67)
      head.rotateX(pitch)
    },
  }
}

// Keep detail in UV space so the fabric grain follows the body rather than
// shimmering in screen space, and fade it before it becomes subpixel.
export function refineSurface(shader) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
    #include <map_fragment>
    vec3 albedo = diffuseColor.rgb;
    float skin = smoothstep(.05, .15, albedo.r - albedo.g) *
                 smoothstep(.08, .25, albedo.g) * smoothstep(.035, .105, albedo.b);
    vec2 weaveUV = vMapUv * 1536.;
    float detail = 1. - smoothstep(.28, 1., max(fwidth(weaveUV.x), fwidth(weaveUV.y)));
    float weave = sin(weaveUV.x * 3.14159) * cos(weaveUV.y * 3.14159);
    vec3 cloth = pow(max(albedo, vec3(.001)), vec3(1.055)) * (1. + .11 * detail * weave);
    vec3 complexion = albedo * vec3(1.06, .94, .95) + vec3(.013, .001, .002);
    diffuseColor.rgb = mix(cloth, complexion, skin);
  `)
}
