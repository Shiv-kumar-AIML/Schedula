import path from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [tailwindcss(), react()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    port: Number(process.env.VITE_PORT) || 4051,
    // Fail loudly instead of hopping to 4052: the API only allows 4051 (CORS), so a silent
    // port change makes sign-in look broken.
    strictPort: true,
  },
})
