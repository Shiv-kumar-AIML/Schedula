import { StrictMode, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster } from 'sonner'
import './index.css'
import App from './App.tsx'
import { useResolvedTheme, watchSystemTheme } from '@/lib/theme'

watchSystemTheme()

// Toasts follow light/dark too, on the same surface as menus.
const TOAST_COLOURS = { '--normal-bg': 'var(--popover)', '--normal-text': 'var(--popover-foreground)', '--normal-border': 'var(--edge)', fontFamily: 'inherit' } as CSSProperties

function Toasts() {
  const theme = useResolvedTheme()
  return <Toaster position="top-right" theme={theme} richColors closeButton style={TOAST_COLOURS} />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <Toasts />
  </StrictMode>,
)
