# Skedula web

The app people use. It talks only to the API (`VITE_API_URL`).

```bash
cp .env.example .env
npm install
npm run dev     # http://localhost:4051
npm run lint && npm run build
```

- `src/lib/api.ts`: axios instance (cookies, CSRF, silent refresh)
- `src/lib/navigation.ts`: sidebar and routes (unbuilt modules are marked `comingSoon`)
- `src/store/usePimonStore.ts`: Pimon chat, streaming
- `src/index.css`: design tokens (placeholder palette until the design is chosen)
- `src/components/ui/`: shadcn/ui components
