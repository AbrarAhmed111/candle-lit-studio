import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  CanvasTexture,
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Scene,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

// The candle on the homepage. Loaded only when its section comes near the
// screen, so three.js never slows the first view. See CandleStage.tsx.

export type CandleLook = { name: string; wax: string; vessel: string }

export type CandleScene = {
  /** Which scent to show. Halfway between two whole numbers is half a turn, where one becomes the next. */
  setPosition: (position: number) => void
  /** 0 while the candle is still below the screen, 1 once it is in place. The view swings down from above. */
  setArrival: (arrival: number) => void
  setLit: (lit: boolean) => void
  /** Stops drawing while the candle is off screen */
  setActive: (active: boolean) => void
  dispose: () => void
}

const WAX_TOP = 1.42
const WICK_TOP = 1.66
const FULL_TURN = Math.PI * 2

const canvasTexture = (width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void) => {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d')!)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

/** A soft round spot, used for the light on the table, the shadow and the smoke */
const spot = (inner: string, outer: string) =>
  canvasTexture(128, 128, ctx => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
    g.addColorStop(0, inner)
    g.addColorStop(1, outer)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 128, 128)
  })

const drawLabel = (ctx: CanvasRenderingContext2D, name: string, font: string) => {
  const { width: w, height: h } = ctx.canvas
  ctx.fillStyle = '#FCF9F3'
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = '#A9692F'
  ctx.lineWidth = 3
  ctx.strokeRect(22, 22, w - 44, h - 44)
  ctx.fillStyle = '#2E1F17'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  let size = 96
  do {
    size -= 4
    ctx.font = `italic ${size}px ${font}`
  } while (ctx.measureText(name).width > w - 110 && size > 28)
  ctx.fillText(name, w / 2, h / 2 - 16)
  ctx.fillStyle = '#6F5546'
  ctx.font = `italic 34px ${font}`
  ctx.fillText('Candle Lit Studio', w / 2, h / 2 + 74)
}

const flameShader = {
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    uniform float time;
    uniform float power;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                 mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    void main() {
      vec2 p = vec2((vUv.x - 0.5) * 2.0, vUv.y);
      // The tip wanders, the base stays on the wick
      float sway = (noise(vec2(time * 1.4, p.y * 1.6 - time * 1.8)) - 0.5) * 0.5 * p.y * p.y;
      p.x += sway;
      float height = mix(0.25, 0.92, power) + (noise(vec2(time * 3.0, 4.0)) - 0.5) * 0.06;
      float y = clamp((p.y - 0.06) / max(height - 0.06, 0.01), 0.0, 1.0);
      float width = 0.4 * pow(y + 0.015, 0.42) * pow(1.0 - y, 0.82) * 1.7;
      float edge = 1.0 - smoothstep(width * 0.35, width, abs(p.x));
      float inside = edge * step(0.06, p.y) * step(p.y, height);
      float core = (1.0 - smoothstep(0.0, width * 0.75, abs(p.x))) * smoothstep(0.0, 0.3, y) * (1.0 - smoothstep(0.5, 0.95, y));
      vec3 colour = mix(vec3(1.0, 0.42, 0.08), vec3(1.0, 0.72, 0.26), edge);
      colour = mix(colour, vec3(1.0, 0.95, 0.78), core);
      // Blue at the foot of a real candle flame
      colour = mix(vec3(0.22, 0.4, 1.0), colour, smoothstep(0.0, 0.2, y));
      float alpha = inside * mix(0.45, 1.0, smoothstep(0.0, 0.25, y)) * smoothstep(0.0, 0.15, power);
      gl_FragColor = vec4(colour * alpha, alpha);
    }`,
}

export async function createCandleScene(
  canvas: HTMLCanvasElement,
  looks: CandleLook[],
  { still, onTap }: { still: boolean; onTap: () => void },
): Promise<CandleScene> {
  const displayFont =
    getComputedStyle(document.documentElement).getPropertyValue('--font-display').trim() || 'Georgia, serif'
  await document.fonts.load(`italic 48px ${displayFont}`).catch(() => {})

  // Throws where WebGL is missing. CandleStage then keeps the drawn candle.
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' })
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.15

  const scene = new Scene()
  const camera = new PerspectiveCamera(27, 1, 0.1, 40)

  const pmrem = new PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const environment = pmrem.fromScene(room, 0.04)
  room.dispose()
  pmrem.dispose()
  scene.environment = environment.texture
  scene.environmentIntensity = 0.28

  scene.add(new HemisphereLight('#fff1da', '#2a1a12', 0.35))
  const rim = new DirectionalLight('#ffe2b8', 0.9)
  rim.position.set(-3, 4, -3)
  scene.add(rim)
  const flameLight = new PointLight('#ffb457', 0, 12, 1.6)
  flameLight.position.set(0, WICK_TOP + 0.35, 0.25)
  scene.add(flameLight)

  // ---------- Candle ----------

  const candle = new Group()
  scene.add(candle)

  // Outer wall, rounded lip, inner wall and floor, turned on a lathe
  const glassProfile = [
    [0, 0],
    [0.88, 0],
    [0.97, 0.03],
    [1, 0.11],
    [1, 2.02],
    [0.985, 2.055],
    [0.955, 2.055],
    [0.94, 2.02],
    [0.94, 0.17],
    [0.88, 0.11],
    [0, 0.11],
  ].map(([x, y]) => new Vector2(x, y))
  const glass = new MeshPhysicalMaterial({
    transparent: true,
    opacity: 0.24,
    roughness: 0.06,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    envMapIntensity: 3.2,
    side: DoubleSide,
    depthWrite: false,
  })
  const jar = new Mesh(new LatheGeometry(glassProfile, 72), glass)
  jar.renderOrder = 3
  candle.add(jar)

  // Wax lets light through: brightest at the pool, fading down the sides
  const sideGlow = canvasTexture(4, 128, ctx => {
    const g = ctx.createLinearGradient(0, 0, 0, 128)
    g.addColorStop(0, '#ffffff')
    g.addColorStop(0.35, '#6b6b6b')
    g.addColorStop(1, '#0a0a0a')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 4, 128)
  })
  const waxSide = new MeshStandardMaterial({ roughness: 0.62, emissiveMap: sideGlow })
  const side = new Mesh(new CylinderGeometry(0.93, 0.9, WAX_TOP - 0.12, 64, 1, true), waxSide)
  side.position.y = 0.12 + (WAX_TOP - 0.12) / 2
  candle.add(side)

  const poolProfile = [
    [0, WAX_TOP - 0.075],
    [0.42, WAX_TOP - 0.07],
    [0.56, WAX_TOP - 0.03],
    [0.74, WAX_TOP],
    [0.93, WAX_TOP + 0.015],
  ].map(([x, y]) => new Vector2(x, y))
  const waxTop = new MeshPhysicalMaterial({
    roughness: 0.3,
    clearcoat: 0.9,
    clearcoatRoughness: 0.12,
    side: DoubleSide,
  })
  candle.add(new Mesh(new LatheGeometry(poolProfile, 64), waxTop))

  const wick = new Mesh(
    new TubeGeometry(
      new CatmullRomCurve3([
        new Vector3(0, WAX_TOP - 0.1, 0),
        new Vector3(0.008, WAX_TOP + 0.08, 0),
        new Vector3(0.03, WICK_TOP, 0),
      ]),
      12,
      0.02,
      8,
    ),
    new MeshStandardMaterial({ color: '#0d0806', roughness: 1, envMapIntensity: 0 }),
  )
  candle.add(wick)

  const labelTexture = canvasTexture(768, 384, ctx => drawLabel(ctx, looks[0].name, displayFont))
  labelTexture.anisotropy = 4
  const labelArc = 1.7
  // Paper glows a little from the lit wax behind it
  const paper = new MeshStandardMaterial({
    map: labelTexture,
    emissiveMap: labelTexture,
    emissive: '#ffd9a8',
    roughness: 0.75,
  })
  const label = new Mesh(new CylinderGeometry(1.008, 1.008, 0.82, 40, 1, true, -labelArc / 2, labelArc), paper)
  label.position.y = 0.78
  label.renderOrder = 4
  candle.add(label)

  // ---------- Table, flame, smoke ----------

  const flat = (size: number, texture: CanvasTexture, y: number, additive: boolean) => {
    const mesh = new Mesh(
      new CircleGeometry(size, 48),
      new MeshBasicMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        ...(additive ? { blending: AdditiveBlending } : {}),
      }),
    )
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = y
    scene.add(mesh)
    return mesh
  }
  const tableLight = flat(2.7, spot('rgba(214,130,52,0.55)', 'rgba(214,130,52,0)'), -0.02, true)
  flat(1.5, spot('rgba(12,7,5,0.95)', 'rgba(12,7,5,0)'), -0.01, false)

  const flameMaterial = new ShaderMaterial({
    ...flameShader,
    uniforms: { time: { value: 0 }, power: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
  const flame = new Mesh(new PlaneGeometry(0.46, 0.92), flameMaterial)
  flame.position.set(0, WICK_TOP + 0.36, 0.02)
  flame.renderOrder = 2
  scene.add(flame)

  const halo = new Sprite(
    new SpriteMaterial({
      map: spot('rgba(255,190,96,0.5)', 'rgba(255,160,60,0)'),
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
  )
  halo.position.set(0, WICK_TOP + 0.35, 0)
  halo.renderOrder = 5
  scene.add(halo)

  const smokeTexture = spot('rgba(234,223,203,0.32)', 'rgba(234,223,203,0)')
  const smoke = Array.from({ length: 12 }, (_, i) => {
    const puff = new Sprite(new SpriteMaterial({ map: smokeTexture, transparent: true, depthWrite: false, opacity: 0 }))
    puff.renderOrder = 6
    scene.add(puff)
    return { puff, delay: i * 0.13 }
  })

  // ---------- State ----------

  let lit = true
  let power = 0
  let smokeAge = Infinity
  let wanted = 0
  let position = 0
  let worn = 0
  let arrival = 1
  // How far the visitor has turned it by hand. It swings back when let go.
  let nudge = 0
  let dragging = false
  let active = false
  let frame = 0
  let last = 0

  const wear = (look: CandleLook) => {
    const wax = new Color(look.wax)
    waxSide.color.copy(wax)
    waxTop.color.copy(wax)
    const warm = wax.clone().lerp(new Color('#ff9a3c'), 0.45)
    waxSide.emissive.copy(warm)
    waxTop.emissive.copy(warm)
    glass.color.set(look.vessel)
    drawLabel((labelTexture.image as HTMLCanvasElement).getContext('2d')!, look.name, displayFont)
    labelTexture.needsUpdate = true
  }
  wear(looks[0])

  const draw = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.05)
    last = now
    const t = now / 1000

    // Follows the scroll with a little weight, so a mouse wheel turns it smoothly
    position = still ? wanted : position + (wanted - position) * (1 - Math.exp(-dt * 9))
    const facing = Math.min(Math.max(Math.round(position), 0), looks.length - 1)
    // The label faces away at the halfway point, so the change is never seen
    if (facing !== worn) {
      worn = facing
      wear(looks[facing])
    }
    if (!dragging) nudge *= Math.exp(-dt * 3)
    candle.rotation.y = position * FULL_TURN + nudge

    const above = still ? 0 : (1 - arrival) ** 2
    camera.position.set(0, 2.75 + above * 5, distance - above * 2)
    camera.lookAt(0, 1.22, 0)
    // It lights itself as it settles into place
    const burning = Number(lit && (still || arrival > 0.8))

    power = still ? burning : power + (burning - power) * (1 - Math.exp(-dt * (burning ? 3.2 : 11)))
    const flicker = still ? 1 : 1 + Math.sin(t * 9.1) * 0.035 + Math.sin(t * 23.7) * 0.025 + Math.sin(t * 3.3) * 0.04
    const glow = power * flicker
    flameMaterial.uniforms.time.value = still ? 1 : t
    flameMaterial.uniforms.power.value = power
    flameLight.intensity = 9 * glow
    waxSide.emissiveIntensity = 0.75 * glow
    waxTop.emissiveIntensity = 0.5 * glow
    paper.emissiveIntensity = 0.32 * glow
    halo.scale.setScalar(2.6 * (0.85 + 0.15 * flicker))
    halo.material.opacity = 0.75 * glow
    tableLight.material.opacity = glow

    smokeAge += dt
    for (const { puff, delay } of smoke) {
      const age = (smokeAge - delay) / 2.2
      const visible = !still && age > 0 && age < 1
      puff.material.opacity = visible ? Math.sin(age * Math.PI) * 0.75 : 0
      if (visible) {
        puff.position.set(Math.sin(age * 5 + delay * 4) * 0.13 * age, WICK_TOP + 0.02 + age * 1.5, 0.05)
        puff.scale.setScalar(0.09 + age * 0.42)
      }
    }

    renderer.render(scene, camera)
  }

  const loop = (now: number) => {
    draw(now)
    // With reduced motion only a drag needs new frames
    frame = active && (!still || dragging) ? requestAnimationFrame(loop) : 0
  }
  const wake = () => {
    if (!active || frame) return
    last = performance.now()
    frame = requestAnimationFrame(loop)
  }

  let distance = 7.6
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!w || !h) return
    // Phones have very dense screens: 1.75 looks the same and draws far fewer pixels
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    // Step back on narrow canvases so the jar never touches the sides
    distance = 7.6 * Math.max(1, 0.8 / camera.aspect)
    camera.updateProjectionMatrix()
    // A resized canvas is blank until the next frame
    last = performance.now()
    draw(last)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)

  // ---------- Dragging ----------

  let startX = 0
  let startY = 0
  let lastX = 0
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return
    dragging = true
    startX = lastX = e.clientX
    startY = e.clientY
    canvas.setPointerCapture(e.pointerId)
    wake()
  }
  const move = (e: PointerEvent) => {
    if (!dragging) return
    nudge += (e.clientX - lastX) * 0.011
    lastX = e.clientX
  }
  const up = (e: PointerEvent) => {
    if (!dragging) return
    dragging = false
    if (Math.hypot(e.clientX - startX, e.clientY - startY) < 6) onTap()
  }
  // The browser took over to scroll the page
  const cancel = () => {
    dragging = false
  }
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('pointerup', up)
  canvas.addEventListener('pointercancel', cancel)

  return {
    setPosition(next) {
      wanted = next
      if (still) draw(performance.now())
      else wake()
    },
    setArrival(next) {
      arrival = next
    },
    setLit(next) {
      if (lit && !next) smokeAge = 0
      lit = next
      if (still) draw(performance.now())
      else wake()
    },
    setActive(next) {
      active = next
      if (next) return wake()
      cancelAnimationFrame(frame)
      frame = 0
    },
    dispose() {
      active = false
      cancelAnimationFrame(frame)
      observer.disconnect()
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', cancel)
      scene.traverse(o => {
        if (!(o instanceof Mesh || o instanceof Sprite)) return
        o.geometry.dispose()
        const material = o.material as MeshStandardMaterial
        material.map?.dispose()
        material.emissiveMap?.dispose()
        material.dispose()
      })
      environment.dispose()
      renderer.dispose()
    },
  }
}
