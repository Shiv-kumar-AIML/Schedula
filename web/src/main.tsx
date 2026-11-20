import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster } from 'sonner'
import './index.css'
import App from './App.tsx'
import { useResolvedTheme, watchSystemTheme } from '@/lib/theme'

watchSystemTheme()

// Toasts follow light/dark too.
function Toasts() {
  const theme = useResolvedTheme()
  return <Toaster position="top-right" theme={theme} richColors closeButton />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <Toasts />
  </StrictMode>,
)
