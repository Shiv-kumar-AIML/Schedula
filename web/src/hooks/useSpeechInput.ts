import { useCallback, useEffect, useRef, useState } from 'react'

// Browser speech-to-text (Web Speech API — Chrome, Edge, Safari). Returns supported=false
// elsewhere so the mic button can simply not render.

interface SpeechRecognitionLike {
  lang: string
  interimResults: boolean
  continuous: boolean
  start(): void
  stop(): void
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onend: (() => void) | null
  onerror: ((event: { error: string }) => void) | null
}

type RecognitionCtor = new () => SpeechRecognitionLike

const getRecognition = (): RecognitionCtor | undefined => {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}

export function useSpeechInput(onTranscript: (text: string) => void) {
  const [listening, setListening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const recognition = useRef<SpeechRecognitionLike | null>(null)
  const supported = typeof window !== 'undefined' && !!getRecognition()

  useEffect(() => () => recognition.current?.stop(), [])

  const start = useCallback(() => {
    const Recognition = getRecognition()
    if (!Recognition) return
    const r = new Recognition()
    r.lang = navigator.language || 'en-US'
    r.interimResults = true
    r.continuous = false
    r.onresult = (event) => {
      const text = Array.from(event.results)
        .map((result) => result[0]?.transcript ?? '')
        .join('')
      onTranscript(text)
    }
    r.onerror = (event) => {
      setError(event.error === 'not-allowed' ? 'Allow microphone access to talk to Pimon.' : 'Didn’t catch that. Try again.')
      setListening(false)
    }
    r.onend = () => setListening(false)
    recognition.current = r
    setError(null)
    setListening(true)
    r.start()
  }, [onTranscript])

  const stop = useCallback(() => recognition.current?.stop(), [])

  return { supported, listening, error, start, stop }
}
