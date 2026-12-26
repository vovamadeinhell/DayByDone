import { monthTitle, type publicSummary } from './monthStory'

// The same contour drawing appears live and on the exported card. Each slide
// bends a family of ellipses into a new orbit around a small set of waypoints.
export function drawOrbit(ctx: CanvasRenderingContext2D, index: number) {
  const turns = [1.14, 0.85, 1.8, 1, 1.75, 1.36, 0.92, 1.1][index]
  const tilt = [0.7, -0.35, -0.4, 0.54, -0.45, 0.28, 0.62, -0.5][index]
  const colors = ['#ac9cfb', '#73b9ff', '#f2bb65', '#59d6a0', '#73b9ff', '#59d6a0', '#f2bb65', '#ac9cfb']
  const pi = Math.PI
  ctx.save()
  ctx.translate(180, 112)
  ctx.scale(0.95, 0.77)
  ctx.rotate(tilt)
  const stroke = ctx.createLinearGradient(-135, -120, 110, 120)
  stroke.addColorStop(0, colors[index])
  stroke.addColorStop(0.45, '#ded4ff')
  stroke.addColorStop(1, '#8772e7')
  ctx.lineWidth = 1.6
  const points = []
  for (let i = 0; i < 34; i++) {
    const t = i / 33
    const x = (t - 0.5) * (index % 2 ? 138 : 60)
    const y = Math.sin(t * pi * 2) * (index % 3 === 1 ? 42 : 20)
    const rot = (t - 0.5) * turns * pi
    const a = (index % 2 === 1 ? 86 : 108) + 10 * Math.cos(t * pi * 3)
    const b = 30 + 32 * Math.sin(pi * t)
    ctx.strokeStyle = stroke
    ctx.globalAlpha = 0.36 + 0.5 * t
    ctx.beginPath()
    ctx.ellipse(x, y, a, b, rot, 0, 2 * pi)
    ctx.stroke()
    if (i === 1 || i === 8 || i === 32) points.push([x + a * Math.cos(rot), y + a * Math.sin(rot)])
  }
  ctx.globalAlpha = 1
  points.forEach(([x, y], i) => {
    const r = 4 + i * 1.75
    ctx.beginPath()
    ctx.ellipse(x, y, r, r * 1.15, 0, 0, pi * 2)
    ctx.fillStyle = i === 0 ? 'white' : colors[index]
    ctx.fill()
    ctx.strokeStyle = '#151425'
    ctx.lineWidth = 2
    ctx.stroke()
  })
  ctx.restore()
}

export function publicImage(month: string, summary: ReturnType<typeof publicSummary>) {
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 1920
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error()
  ctx.scale(3, 3)
  ctx.fillStyle = '#151425'
  ctx.fillRect(0, 0, 360, 640)
  ctx.textAlign = 'center'
  const text = (value: string, y: number, size: number, color = '#f5f6fa', weight = 700) => {
    ctx.font = weight + ' ' + size + 'px "Manrope Variable", Manrope, sans-serif'
    ctx.fillStyle = color
    ctx.fillText(value, 180, y, 310)
  }
  text('DayByDone', 51, 18)
  text(monthTitle(month), 81, 14, '#c1b5ff')
  ctx.save()
  ctx.translate(0, 104)
  drawOrbit(ctx, summary.index)
  ctx.restore()
  text(summary.title, 371, 26)
  text(String(summary.count), 465, 78, '#c1b5ff', 800)
  text(summary.caption, 507, 18)
  text('Small steps. Real growth.', 593, 13, '#b5b5cf', 500)
  return canvas.toDataURL('image/png')
}
