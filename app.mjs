import {calibrate} from './calibration.mjs'

const canvas = document.querySelector('#camera')
const setup = document.querySelector('#setup')
const arView = document.querySelector('#ar-view')
const setupStatus = document.querySelector('#setup-status')
const start = document.querySelector('#start')
const reset = document.querySelector('#reset')
const exit = document.querySelector('#exit')
const step = document.querySelector('#step')
const hint = document.querySelector('#hint')

let classroom
let XR8
let THREE
let overlays
let cameraReady = false
let tracking = false
let firstPoint
let aligned = false

async function loadClassroom() {
  const response = await fetch('./seats.json')
  if (!response.ok) throw new Error('座席の設定ファイルを読み込めませんでした。')
  const config = await response.json()
  if (!Number.isFinite(config.baselineMeters) || config.baselineMeters <= 0 ||
      !Array.isArray(config.seats) || config.seats.length !== 3 ||
      !config.seats.every(seat => typeof seat.id === 'string' && typeof seat.label === 'string' &&
        [seat.right, seat.forward, seat.height].every(Number.isFinite))) {
    throw new Error('seats.json の基準点間距離と3席分の座標を確認してください。')
  }
  return config
}

function loadEngine() {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://cdn.jsdelivr.net/npm/@8thwall/engine-binary@1/dist/xr.js'
    script.crossOrigin = 'anonymous'

    const loaded = () => {
      clearTimeout(timeout)
      resolve(window.XR8)
    }
    const failed = () => {
      clearTimeout(timeout)
      window.removeEventListener('xrloaded', loaded)
      reject(new Error('ARエンジンを読み込めませんでした。通信を確認して再読み込みしてください。'))
    }
    const timeout = setTimeout(failed, 30000)
    window.addEventListener('xrloaded', loaded, {once: true})
    script.addEventListener('error', failed, {once: true})
    document.head.append(script)
  })
}

function updateGuide() {
  reset.hidden = !firstPoint && !aligned
  if (!cameraReady) {
    step.textContent = 'カメラを起動しています'
    hint.textContent = '許可を求められたら、カメラの使用を許可してください。'
  } else if (!tracking) {
    step.textContent = '床を認識しています'
    hint.textContent = '床を映しながら、端末をゆっくり左右に動かしてください。'
  } else if (aligned) {
    step.textContent = 'A・B・C席を表示中'
    hint.textContent = ''
  } else if (firstPoint) {
    step.textContent = '2 / 2　床の基準点②'
    hint.textContent = '同じ床に貼った②の印の中央をタップしてください。'
  } else {
    step.textContent = '1 / 2　床の基準点①'
    hint.textContent = '①の印の中央をタップしてください。'
  }
}

function makeSprite(title, subtitle) {
  const image = document.createElement('canvas')
  image.width = 512
  image.height = 256
  const context = image.getContext('2d')
  context.fillStyle = '#ffdd88'
  context.beginPath()
  context.roundRect(8, 8, 496, subtitle ? 205 : 240, 28)
  context.fill()
  if (subtitle) {
    context.beginPath()
    context.moveTo(225, 209)
    context.lineTo(287, 209)
    context.lineTo(256, 248)
    context.fill()
  }
  context.fillStyle = '#202b2b'
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.font = 'bold 82px sans-serif'
  context.fillText(title, 256, subtitle ? 78 : 128, 460)
  if (subtitle) {
    context.font = 'bold 45px sans-serif'
    context.fillText(subtitle, 256, 159, 460)
  }

  const texture = new THREE.CanvasTexture(image)
  texture.colorSpace = THREE.SRGBColorSpace
  return new THREE.Sprite(new THREE.SpriteMaterial({map: texture}))
}

function clearPlacement() {
  firstPoint = undefined
  aligned = false
  for (const sprite of [...overlays.children]) {
    sprite.material.map.dispose()
    sprite.material.dispose()
    overlays.remove(sprite)
  }
  updateGuide()
}

function placePoint(event) {
  if (!event.isPrimary || !tracking || aligned) return
  const bounds = canvas.getBoundingClientRect()
  const x = (event.clientX - bounds.left) / bounds.width
  const y = (event.clientY - bounds.top) / bounds.height
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return

  const [hit] = XR8.XrController.hitTest(x, y, ['FEATURE_POINT'])
  const point = hit?.position
  if (!point || ![point.x, point.y, point.z].every(Number.isFinite)) {
    hint.textContent = '床の位置を取得できませんでした。印の周囲をゆっくり映してから再度タップしてください。'
    return
  }

  if (!firstPoint) {
    firstPoint = {...point}
    const marker = makeSprite('①')
    marker.position.set(firstPoint.x, firstPoint.y + 0.06, firstPoint.z)
    marker.scale.set(0.16, 0.08, 1)
    overlays.add(marker)
    updateGuide()
    return
  }

  let mapSeat
  try {
    mapSeat = calibrate(firstPoint, point, classroom.baselineMeters)
  } catch (error) {
    hint.textContent = error.message
    return
  }

  const scale = Math.hypot(point.x - firstPoint.x, point.z - firstPoint.z) /
    classroom.baselineMeters
  clearPlacement()
  for (const seat of classroom.seats) {
    const {x, y, z} = mapSeat(seat)
    const sprite = makeSprite(seat.id + '席', seat.label)
    sprite.position.set(x, y, z)
    sprite.scale.set(0.48 * scale, 0.24 * scale, 1)
    overlays.add(sprite)
  }
  aligned = true
  updateGuide()
}

function showFailure(error) {
  console.error(error)
  arView.hidden = true
  setup.hidden = false
  start.disabled = true
  setupStatus.textContent = 'ARを起動できませんでした。カメラ・モーションの権限を確認し、ページを再読み込みしてください。'
}

// Match the drawing buffer to the full viewport so XR8 uses the same aspect
// ratio for the camera image, overlay projection and tap coordinates.
function resizeCamera() {
  const {width, height} = arView.getBoundingClientRect()
  if (width <= 0 || height <= 0) return

  const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5)
  const bufferWidth = Math.round(width * pixelRatio)
  const bufferHeight = Math.round(height * pixelRatio)
  if (canvas.width !== bufferWidth) canvas.width = bufferWidth
  if (canvas.height !== bufferHeight) canvas.height = bufferHeight
}

function startAR() {
  setup.hidden = true
  arView.hidden = false
  resizeCamera()
  updateGuide()

  try {
    const viewportObserver = new ResizeObserver(resizeCamera)
    XR8.XrController.configure({scale: 'absolute'})
    XR8.addCameraPipelineModules([
      XR8.GlTextureRenderer.pipelineModule(),
      XR8.Threejs.pipelineModule(),
      XR8.XrController.pipelineModule(),
      {
        name: 'seat-notes',
        onAttach: () => viewportObserver.observe(arView),
        onDetach: () => viewportObserver.disconnect(),
        onVideoSizeChange: resizeCamera,
        onCanvasSizeChange: resizeCamera,
        onDeviceOrientationChange: resizeCamera,
        onStart: () => {
          cameraReady = true
          updateGuide()
          const {scene, camera} = XR8.Threejs.xrScene()
          overlays = new THREE.Group()
          overlays.visible = false
          scene.add(overlays)
          XR8.XrController.updateCameraProjectionMatrix({
            origin: camera.position,
            facing: camera.quaternion,
          })
        },
        onUpdate: ({processCpuResult}) => {
          const nextTracking = processCpuResult?.reality?.trackingStatus === 'NORMAL'
          if (nextTracking === tracking || !overlays) return
          tracking = nextTracking
          overlays.visible = tracking
          updateGuide()
        },
        onException: showFailure,
      },
    ])
    XR8.run({canvas, allowedDevices: XR8.XrConfig.device().MOBILE})
  } catch (error) {
    showFailure(error)
  }
}

async function prepare() {
  try {
    classroom = await loadClassroom()
    document.querySelector('#layout-note').textContent =
      '①と②の間を ' + classroom.baselineMeters + ' m にします。席は図のように①→②の左側（奥）に並べます。'
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('スマートフォンでは、このページをHTTPSのURLで開いてください。')
    }
    THREE = await import('https://cdn.jsdelivr.net/npm/three@0.160.1/build/three.module.js')
    window.THREE = THREE
    XR8 = await loadEngine()
    await XR8.loadChunk('slam')
    start.disabled = false
    setupStatus.textContent = '床に①と②の目印を置いたら、ARを開始してください。'
  } catch (error) {
    setupStatus.textContent = error.message
  }
}

start.addEventListener('click', startAR)
reset.addEventListener('click', clearPlacement)
exit.addEventListener('click', () => location.reload())
canvas.addEventListener('pointerup', placePoint)
prepare()
