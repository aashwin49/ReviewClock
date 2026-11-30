# ReviewClock

**A real-time GitHub pull request review tracker.** ReviewClock shows which PRs are awaiting review, who they are waiting on, and which reviews are stalled.

**Live demo:** [review-clock.vercel.app](https://review-clock.vercel.app) · [Preview with sample data](https://review-clock.vercel.app/?mock=1)

## Demo

[![ReviewClock Demo](docs/demo/reviewclock-demo.gif)](docs/demo/reviewclock-demo.mp4)

[Watch full 1080p demo with audio (MP4)](docs/demo/reviewclock-demo.mp4) · [Poster frame](docs/demo/reviewclock-demo.jpg)

## Features

- Live review board with PR status, waiting time, reviewer, search, and stalled indicators
- PR detail view with review verdicts and event timeline
- GitHub webhook delivery log with processing status
- Repository connection, account authentication, and configurable stall thresholds
- Live updates over Server-Sent Events, with reconnect and activity replay

## Engineering highlights

- Verifies GitHub webhook signatures against the raw request body using HMAC-SHA256
- Uses a MongoDB inbox, unique delivery IDs, and an asynchronous worker for idempotent event processing
- Recovers deliveries left in processing after a worker interruption
- Derives PR state from lifecycle and review events, including out-of-order deliveries

## Tech stack

React · Vite · Node.js · Express · MongoDB · Mongoose · Server-Sent Events

## Run locally

Requirements: Node.js and MongoDB.

1. Configure the backend environment in `backend/.env`:

   ```env
   MONGODB_URI=mongodb://127.0.0.1:27017/reviewclock
   JWT_SECRET=replace-with-a-random-secret-at-least-32-characters-long
   FRONTEND_ORIGIN=http://localhost:5173
   ```

2. In separate terminals, install dependencies and start the API, worker, and frontend:

   ```sh
   cd backend && npm ci && npm start
   cd backend && npm run worker
   cd frontend && npm ci && npm run dev
   ```

   The Vite development server proxies API and webhook requests to `http://localhost:3000` by default. Open the local URL it prints (usually `http://localhost:5173`).

## Tests

Run the backend suite against a disposable MongoDB test database:

```sh
cd backend
MONGODB_URI_TEST=mongodb://127.0.0.1:27017/reviewclock_test npm test
```

The frontend production build can be created with `cd frontend && npm ci && npm run build`.
