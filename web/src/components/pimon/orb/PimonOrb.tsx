import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { FACE, MOODS, type PimonMood } from './moods'
import { glassFragmentShader, glassVertexShader, shadowFragmentShader, shadowVertexShader } from './pimonShader'

// Pimon, the character (D31): a jelly-glass bubble with a face, two little hands and two feet.
// It says hello by waving when it first appears, when you point at it and when a task is
// done; it blinks, breathes, and rocks while it searches. Colours and motion come from moods.ts.

const Z_AXIS = new THREE.Vector3(0, 0, 1)
const WAVE_SECONDS = 2.4
const HAND_REST = new THREE.Vector3(1.04, -0.22, 0.12)
const HAND_SCALE: [number, number, number] = [0.2, 0.21, 0.19]
const HAND_RAISED = new THREE.Vector3(1.2, 0.32, 0.16)

/** Moves a number uniform a step toward its target (three.js uniforms are mutated in place). */
function easeTo(uniform: { value: number }, to: number, k: number) {
  uniform.value += (to - uniform.value) * k
}

/** Places its children on the body's surface (unit sphere) at (x, y), facing outward. */
function OnSurface({ x, y, lift = 0.004, children }: { x: number; y: number; lift?: number; children: ReactNode }) {
  const { position, quaternion } = useMemo(() => {
    const normal = new THREE.Vector3(x, y, Math.sqrt(Math.max(0, 1 - x * x - y * y))).normalize()
    return { position: normal.clone().multiplyScalar(1 + lift), quaternion: new THREE.Quaternion().setFromUnitVectors(Z_AXIS, normal) }
  }, [x, y, lift])
  return (
    <group position={position} quaternion={quaternion}>
      {children}
    </group>
  )
}

const Ink = ({ color = FACE.ink }: { color?: string }) => <meshBasicMaterial color={color} toneMapped={false} />

function Eye({ eyeRef }: { eyeRef: React.RefObject<THREE.Group | null> }) {
  return (
    <group ref={eyeRef}>
      <mesh scale={[0.066, 0.09, 0.03]}>
        <sphereGeometry args={[1, 24, 16]} />
        <Ink />
      </mesh>
      <mesh position={[0.02, 0.032, 0.026]} scale={0.02}>
        <sphereGeometry args={[1, 12, 8]} />
        <Ink color={FACE.shine} />
      </mesh>
    </group>
  )
}

function Cheek() {
  return (
    <mesh scale={[0.11, 0.065, 0.015]}>
      <sphereGeometry args={[1, 24, 12]} />
      <meshBasicMaterial color={FACE.cheek} transparent opacity={0.85} depthWrite={false} toneMapped={false} />
    </mesh>
  )
}

interface PimonProps {
  mood: PimonMood
  reducedMotion: boolean
}

function Pimon({ mood, reducedMotion }: PimonProps) {
  const root = useRef<THREE.Group>(null)
  const upper = useRef<THREE.Group>(null)
  const hand = useRef<THREE.Mesh>(null)
  const leftEye = useRef<THREE.Group>(null)
  const rightEye = useRef<THREE.Group>(null)

  // One set of colours, shared by the body and the (paler) limbs: both uniform maps hold the
  // same colour objects, so one mood transition drives every part.
  const uniforms = useMemo(() => {
    const m = MOODS.idle
    const colors = {
      uTop: { value: new THREE.Color(m.top) },
      uBottom: { value: new THREE.Color(m.bottom) },
      uRim: { value: new THREE.Color(m.rim) },
      uBlush: { value: new THREE.Color(FACE.blush) },
      uGlow: { value: m.glow },
    }
    return {
      colors,
      body: { ...colors, uLimb: { value: 0 } },
      limb: { ...colors, uLimb: { value: 1 } },
      shadow: { uColor: { value: new THREE.Color(FACE.shadow) }, uOpacity: { value: 0.32 } },
    }
  }, [])

  const target = useMemo(() => ({ top: new THREE.Color(), bottom: new THREE.Color(), rim: new THREE.Color() }), [])
  const motion = useRef({ speed: MOODS.idle.speed, bob: MOODS.idle.bob, sway: 0, phase: 0 })
  // Wave timing in clock seconds: the first hello starts shortly after Pimon appears.
  const wave = useRef({ start: 0.4, requested: false })
  const blink = useRef({ at: 2.5 })

  // Finishing a task earns a wave.
  useEffect(() => {
    if (mood === 'done') wave.current.requested = true
  }, [mood])

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime
    const m = MOODS[mood]
    const ease = 1 - Math.pow(0.02, delta) // frame-rate independent smoothing

    target.top.set(m.top)
    target.bottom.set(m.bottom)
    target.rim.set(m.rim)
    const c = uniforms.colors
    c.uTop.value.lerp(target.top, ease)
    c.uBottom.value.lerp(target.bottom, ease)
    c.uRim.value.lerp(target.rim, ease)
    easeTo(c.uGlow, m.glow, ease)

    const mo = motion.current
    mo.speed += (m.speed - mo.speed) * ease
    mo.bob += (m.bob - mo.bob) * ease
    mo.sway += (m.sway - mo.sway) * ease
    mo.phase += delta * mo.speed

    if (wave.current.requested) {
      // Don't restart a wave that's already going.
      if (t - wave.current.start > WAVE_SECONDS) wave.current.start = t
      wave.current.requested = false
    }
    const since = t - wave.current.start
    // 0 → 1 → 0 over the wave, with soft in and out.
    const raise = reducedMotion
      ? 1
      : since < 0 || since > WAVE_SECONDS
        ? 0
        : THREE.MathUtils.smoothstep(since, 0, 0.35) * (1 - THREE.MathUtils.smoothstep(since, WAVE_SECONDS - 0.4, WAVE_SECONDS))

    if (upper.current) {
      const bounce = reducedMotion ? 0 : Math.sin(mo.phase * 2)
      upper.current.position.y = mo.bob * bounce
      upper.current.scale.set(1 - mo.bob * 0.35 * bounce, 1 + mo.bob * 0.5 * bounce, 1)
      upper.current.rotation.z = reducedMotion ? 0 : mo.sway * Math.sin(t * 2.2)
    }

    if (hand.current) {
      hand.current.position.lerpVectors(HAND_REST, HAND_RAISED, raise)
      const wiggle = reducedMotion ? 0 : Math.sin(since * 11) * raise
      hand.current.position.x += wiggle * 0.05
      hand.current.rotation.z = wiggle * 0.45
    }

    // Blink every few seconds (eyes squash for ~0.14 s).
    if (!reducedMotion && t > blink.current.at + 0.14) blink.current.at = t + 2.4 + Math.random() * 3
    const eyeY = !reducedMotion && t > blink.current.at ? 0.12 : 1
    leftEye.current?.scale.set(1, eyeY, 1)
    rightEye.current?.scale.set(1, eyeY, 1)

    // Turn a little toward the pointer, like it's paying attention.
    if (root.current && !reducedMotion) {
      const { x, y } = state.pointer
      root.current.rotation.y += (x * 0.35 - root.current.rotation.y) * ease * 0.5
      root.current.rotation.x += (-y * 0.15 - root.current.rotation.x) * ease * 0.5
    }
  })

  const sayHello = () => {
    wave.current.requested = true
  }

  return (
    <group ref={root} position={[-0.05, 0.1, 0]}>
      {/* Soft shadow on the ground. */}
      <mesh position={[0, -1.2, -0.35]} scale={[1.8, 0.34, 1]} renderOrder={-1}>
        <planeGeometry args={[1, 1]} />
        <shaderMaterial vertexShader={shadowVertexShader} fragmentShader={shadowFragmentShader} uniforms={uniforms.shadow} transparent depthWrite={false} />
      </mesh>

      {/* Feet stay planted while the body breathes. */}
      {[-0.3, 0.3].map((x) => (
        <mesh key={x} position={[x, -1.02, 0.1]} scale={[1.05, 1, 1.1]}>
          <capsuleGeometry args={[0.17, 0.14, 8, 20]} />
          <shaderMaterial vertexShader={glassVertexShader} fragmentShader={glassFragmentShader} uniforms={uniforms.limb} />
        </mesh>
      ))}

      <group ref={upper}>
        <group scale={[1.04, 1, 1]}>
          <mesh onPointerOver={sayHello}>
            <sphereGeometry args={[1, 64, 48]} />
            <shaderMaterial vertexShader={glassVertexShader} fragmentShader={glassFragmentShader} uniforms={uniforms.body} />
          </mesh>

          {/* Face */}
          <OnSurface x={-0.33} y={0.1}>
            <Eye eyeRef={leftEye} />
          </OnSurface>
          <OnSurface x={0.33} y={0.1}>
            <Eye eyeRef={rightEye} />
          </OnSurface>
          <OnSurface x={0} y={-0.02} lift={0.01}>
            <mesh rotation-z={Math.PI} scale={[1, 0.75, 1]}>
              <torusGeometry args={[0.115, 0.019, 10, 32, Math.PI]} />
              <Ink />
            </mesh>
          </OnSurface>
          <OnSurface x={-0.5} y={-0.06}>
            <Cheek />
          </OnSurface>
          <OnSurface x={0.5} y={-0.06}>
            <Cheek />
          </OnSurface>
        </group>

        {/* Hands: the left one rests, the right one waves hello. */}
        <mesh position={[-1.04, -0.22, 0.12]} scale={HAND_SCALE}>
          <sphereGeometry args={[1, 24, 16]} />
          <shaderMaterial vertexShader={glassVertexShader} fragmentShader={glassFragmentShader} uniforms={uniforms.limb} />
        </mesh>
        <mesh ref={hand} position={HAND_REST} scale={HAND_SCALE} onPointerOver={sayHello}>
          <sphereGeometry args={[1, 24, 16]} />
          <shaderMaterial vertexShader={glassVertexShader} fragmentShader={glassFragmentShader} uniforms={uniforms.limb} />
        </mesh>
      </group>
    </group>
  )
}

const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

// Pimon's motion is gentle, so 30 frames a second looks the same as 60 at half the GPU cost.
const FPS = 30

/** Drives rendering at FPS while Pimon is on screen (Canvas runs in "demand" mode). */
function Ticker({ running }: { running: boolean }) {
  const invalidate = useThree((state) => state.invalidate)
  useEffect(() => {
    if (!running) return
    invalidate()
    const id = window.setInterval(() => invalidate(), 1000 / FPS)
    return () => window.clearInterval(id)
  }, [running, invalidate])
  return null
}

/**
 * Pimon in 3D. Give it a square box. Renders only while on screen (no GPU work when scrolled
 * away); with reduced motion it holds a still "hello" pose. Load it with React.lazy (LazyOrb)
 * so three.js stays out of the main bundle.
 */
export default function PimonOrb({ mood = 'idle', className, onContextLost }: { mood?: PimonMood; className?: string; onContextLost?: () => void }) {
  const wrapper = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(true)
  // No frames while the tab is in the background either.
  const [tabShown, setTabShown] = useState(() => document.visibilityState === 'visible')
  const [reducedMotion] = useState(prefersReducedMotion)

  useEffect(() => {
    const update = () => setTabShown(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])

  useEffect(() => {
    const el = wrapper.current
    if (!el) return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0 })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={wrapper} className={className} aria-hidden>
      <Canvas
        frameloop="demand"
        dpr={[1, 1.5]}
        camera={{ position: [0, 0, 4.2], fov: 40 }}
        gl={{ antialias: true, alpha: true, powerPreference: 'default' }}
        onCreated={({ gl }) => gl.domElement.addEventListener('webglcontextlost', () => onContextLost?.(), { once: true })}
      >
        <Ticker running={visible && tabShown} />
        <Pimon mood={mood} reducedMotion={reducedMotion} />
      </Canvas>
    </div>
  )
}
