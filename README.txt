# QuickPay Vercel deployment bundle

## Files
- `index.js`: all QuickPay backend logic (Express routes, MongoDB, Socket.IO, Redis notifications).
- `api/[...path].js`: tiny Vercel REST route wrapper.
- `api/socket-io.js`: tiny Vercel Socket.IO route wrapper.
- `vercel.json`: Vercel routing configuration.

## Install
```bash
npm install
```

## Vercel environment variables
- `MONGODB_URI` (recommended), OR `DB_USER` and `DB_PASS`
- `ACCESS_TOKEN_SECRET`
- `UPSTASH_REDIS_REST_URL`
- `UPSTASH_REDIS_REST_TOKEN`
- `REDIS_URL` (Upstash TCP/TLS connection URL, starts with rediss://)

## Deploy
```bash
npx vercel
npx vercel --prod
```

## Endpoints
- Health: `/api/health`
- REST endpoints: `/api/auth/register`, `/api/auth/login`, etc.
- Socket.IO path: `/api/socket-io/socket.io`

## Frontend Socket.IO client
Use `transports: ["websocket"]` and `path: "/api/socket-io/socket.io"` in production.
Send the JWT as `auth: { token }`.
For local development, use `path: "/socket.io"` and the local backend URL.

IMPORTANT: This package preserves the business routes from the supplied backend file. Review the transaction business logic and test it in a non-production environment before handling real money.
