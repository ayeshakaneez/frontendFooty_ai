# Footy AI frontend

This React and Vite web app connects to the Footy AI backend for football video uploads, batch analysis, player identification, match history, highlights and written match summaries.

## Run locally

Use Node.js 22.12 or later. From this folder, run the following commands and open the local URL printed by Vite.

```sh
npm ci
npm run dev
```

The frontend calls the backend on port 8001 on the same hostname by default. To connect to a different server, copy `.env.example` to `.env.local`, set `VITE_API_BASE_URL` to the backend URL and restart Vite.

The **Generate written summary** button requires the backend endpoint `POST /api/matches/{match_id}/written-summary` and Gemma 3 4B installed in Ollama on the backend computer.

## Check the frontend

```sh
npm run build
node --experimental-vm-modules --test tests/api.test.mjs
```
