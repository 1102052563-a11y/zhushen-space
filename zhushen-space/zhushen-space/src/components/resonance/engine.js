import { withBrush, wave } from './brush.js'
import { equipmentScene } from './forge.js'
import { ascend } from './ascend.js'
import { biology } from './biology.js'

// Keep all offscreen buffers local to the mounted detail view. Lists never mount a scene.
export function painter(ctx, kind, level, motif, color){
  const draw = kind === 'tier' ? ascend(level) : kind === 'bio' ? biology(level) : equipmentScene(motif,level)
  return time => withBrush(ctx, () => {
    draw(time+.85)
    if(level && time<1.1)wave(time,level,color)
  })
}
