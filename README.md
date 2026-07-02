# Return Triage Agent

Next.js app and CLI for a Currys-style return triage agent.

## Fresh clone setup

```bash
npm install
cp .env.example .env.local
npm run dev
```

On Windows PowerShell, if `npm` is blocked by script execution policy, use:

```powershell
npm.cmd install
Copy-Item .env.example .env.local
npm.cmd run dev
```

Then add a real `OPENAI_API_KEY` to `.env.local` and open http://localhost:3000.

## Required local environment

- Node.js 20 or newer.
- `OPENAI_API_KEY` in `.env.local` for the web API and live LLM flows.
- `OPENAI_MODEL` is optional. The app defaults to `gpt-4o-mini`.

`.env.local` is intentionally ignored by Git so secrets are not committed.

## Useful commands

```bash
npm run dev
npm run build
npm run lint
npm run test:throwaway
npm run triage -- "I bought a laptop online yesterday and it is faulty"
npm run triage -- --offline "I bought a laptop online yesterday and it is faulty"
npm run triage:chat
```

## API

`POST /api/triage`

```json
{
  "input": "I bought a laptop online yesterday and it is faulty"
}
```

The endpoint requires `OPENAI_API_KEY`.
