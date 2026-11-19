import { useEffect } from 'react'

// "Teams · Skedula" in the browser tab, so open tabs and history are tellable apart.
export function usePageTitle(title?: string | null) {
  useEffect(() => {
    document.title = title ? `${title} · Skedula` : 'Skedula'
  }, [title])
}
