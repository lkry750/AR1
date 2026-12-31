export function calibrate(first, second, baselineMeters) {
  const dx = second.x - first.x
  const dz = second.z - first.z
  const distance = Math.hypot(dx, dz)
  if (!Number.isFinite(distance) || distance < 0.2) {
    throw new Error('②を①から離れた床の印に合わせてください。')
  }
  if (Math.abs(second.y - first.y) > distance * 0.18) {
    throw new Error('2点の高さが合いません。同じ床の高さにある②をタップしてください。')
  }

  const scale = distance / baselineMeters
  const rightX = dx / distance
  const rightZ = dz / distance
  const floorY = (first.y + second.y) / 2

  return ({right, forward, height}) => ({
    x: first.x + scale * (right * rightX + forward * rightZ),
    y: floorY + scale * height,
    z: first.z + scale * (right * rightZ - forward * rightX),
  })
}
