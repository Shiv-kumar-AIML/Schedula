import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { MOODS, type PimonMood } from './moods'
import { orbFragmentShader, orbVertexShader, ringFragmentShader, ringVertexShader } from './orbShader'

interface OrbProps {
  mood: PimonMood
  reducedMotion: boolean
  ring: boolean
}

const RING_INNER = 1.3
const RING_OUTER = 1.78

function Orb({ mood, reducedMotion, ring }: OrbProps) {
  const mesh = useRef<THREE.Mesh>(null)
  const ringGroup = useRef<THREE.Group>(null)
  const pointerTarget = useRef(new THREE.Vector3())

  const uniforms = useMemo(() => {
    const m = MOODS.idle
    return {
      uTime: { value: 0 },
      uAmp: { value: m.amp },
      uFreq: { value: 1.05 },
      uPointer: { value: new THREE.Vector3() },
      uCore: { value: new THREE.Color(m.core) },
      uMid: { value: new THREE.Color(m.mid) },
      uRim: { value: new THREE.Color(m.rim) },
      uEmber: { value: new THREE.Color('#ff8fa3') },
      uWarm: { value: m.warm },
      uGlow: { value: m.glow },
    }
  }, [])

  // The ring shares the orb's uniform objects, so one mood transition drives both.
  const ringUniforms = useMemo(
    () => ({
      uTime: uniforms.uTime,
      uGlow: uniforms.uGlow,
      uWarm: uniforms.uWarm,
      uMid: uniforms.uMid,
      uRim: uniforms.uRim,
      uEmber: uniforms.uEmber,
      uInner: { value: RING_INNER },
      uOuter: { value: RING_OUTER },
    }),
    [uniforms],
  )

  // Targets as THREE.Color so we can lerp every frame without allocating.
  const target = useMemo(() => ({ core: new THREE.Color(), mid: new THREE.Color(), rim: new THREE.Color() }), [])
  const speed = useRef(MOODS.idle.speed)

  useFrame((state, delta) => {
    const m = MOODS[mood]
    const ease = 1 - Math.pow(0.02, delta) // frame-rate independent smoothing
    target.core.set(m.core)
    target.mid.set(m.mid)
    target.rim.set(m.rim)
    uniforms.uCore.value.lerp(target.core, ease)
    uniforms.uMid.value.lerp(target.mid, ease)
    uniforms.uRim.value.lerp(target.rim, ease)
    uniforms.uWarm.value += (m.warm - uniforms.uWarm.value) * ease
    uniforms.uGlow.value += (m.glow - uniforms.uGlow.value) * ease
    uniforms.uAmp.value += ((reducedMotion ? m.amp * 0.5 : m.amp) - uniforms.uAmp.value) * ease
    speed.current += (m.speed - speed.current) * ease
    uniforms.uTime.value += delta * (reducedMotion ? 0.05 : speed.current)

    // Lean toward the pointer (in view space → roughly the front hemisphere).
    const { x, y } = state.pointer
    pointerTarget.current.set(x * 0.9, y * 0.9, 0.7).normalize().multiplyScalar(Math.min(1, Math.hypot(x, y) + 0.2))
    uniforms.uPointer.value.lerp(pointerTarget.current, ease)

    if (mesh.current) {
      mesh.current.rotation.y += delta * (reducedMotion ? 0.01 : 0.08)
      mesh.current.rotation.x += (y * 0.25 - mesh.current.rotation.x) * ease * 0.5
    }
    // The ring tips a little toward the pointer, like the orb leans into attention.
    if (ringGroup.current) {
      ringGroup.current.rotation.x += (y * -0.12 - ringGroup.current.rotation.x) * ease * 0.4
      ringGroup.current.rotation.y += (x * 0.1 - ringGroup.current.rotation.y) * ease * 0.4
    }
  })

  return (
    <>
      <mesh ref={mesh}>
        <icosahedronGeometry args={[1, 96]} />
        <shaderMaterial vertexShader={orbVertexShader} fragmentShader={orbFragmentShader} uniforms={uniforms} />
      </mesh>
      {ring && (
        <group ref={ringGroup}>
          {/* Tilted on a diagonal (outer group), seen from slightly above (the mesh). */}
          <group rotation-z={-0.3}>
            <mesh rotation-x={-Math.PI / 2 + 0.36} renderOrder={1}>
              <ringGeometry args={[RING_INNER, RING_OUTER, 256, 1]} />
              <shaderMaterial
                vertexShader={ringVertexShader}
                fragmentShader={ringFragmentShader}
                uniforms={ringUniforms}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
              />
            </mesh>
          </group>
        </group>
      )}
    </>
  )
}

const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Pimon's orb, optionally with its ring (pulls the camera back; give it a 4:3 box so the
 * ring's ends stay in frame). Renders only while on screen (no GPU work when scrolled away) and slows to
 * near-still for people who prefer reduced motion. Load it with React.lazy — three.js is
 * kept out of the main bundle.
 */
export default function PimonOrb({ mood = 'idle', ring = false, className }: { mood?: PimonMood; ring?: boolean; className?: string }) {
  const wrapper = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(true)
  const [reducedMotion] = useState(prefersReducedMotion)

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
        frameloop={visible ? 'always' : 'never'}
        dpr={[1, 1.75]}
        camera={{ position: [0, 0, ring ? 4.1 : 3.4], fov: 40 }}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      >
        <Orb mood={mood} reducedMotion={reducedMotion} ring={ring} />
      </Canvas>
    </div>
  )
}
