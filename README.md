# Oxypace

**Real-time community, messaging, and live voice/video platform** spanning Web, Android, and Desktop.

Live: [oxypace.com.tr](https://oxypace.com.tr)

---

## Overview

Oxypace combines portal-based communities, rich media feeds, real-time direct messaging, and LiveKit-powered audio/video rooms inside a fast monochrome interface. Designed for smooth cross-device performance, it pairs a React/Vite web frontend and Capacitor native Android application with a clustered Node.js + Socket.IO + MongoDB backend.

## Core Features

- **Portals & Channels** — Public, private (approval-based), and restricted communities with text, media, voice, and conference channels, custom badges, moderation controls, and real-time member presence.
- **Rich Media Feed & Built-in Photo Studio** — Multi-attachment posts (images, videos, audio with cover palette extraction, PDFs, folders), adaptive HLS/MP4 playback, camera capture, and an integrated canvas photo editor (crop, rotate, draw/annotate, mosaic censor, text overlays, and filters).
- **Real-Time Direct Messaging** — Instant 1-on-1 chat via Socket.IO + Redis adapter, typing indicators, read receipts, media attachments, reactions, and inline native Android quick-reply notifications.
- **Live Voice & Video Rooms** — WebRTC audio/video rooms powered by LiveKit, screen sharing with system audio capture on Android, Picture-in-Picture (PiP), and synchronized Watch Party playback.
- **Cross-Platform Delivery** — Web (Netlify + Next.js editorial blog), native Android app (Capacitor + FCM push notifications + OTA live updates), and Electron desktop wrapper.
- **Media & Performance Pipeline** — Server-side Sharp WebP optimization, Cloudflare R2 object storage served over a custom CDN, RAM-first client caching, and native Android disk image caching.

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Web Client** | React, Vite, React Router, Zustand, Lucide Icons, HLS.js |
| **Mobile (Android)** | Capacitor 8, Java native plugins, Firebase Cloud Messaging, Capgo OTA Updater |
| **Editorial Blog** | Next.js |
| **Backend & Real-Time** | Node.js (ESM), Express, Socket.IO, Redis Adapter, LiveKit SDK, PM2 Cluster |
| **Database & Storage** | MongoDB (Mongoose), Cloudflare R2, Sharp, FFmpeg |

## Project Structure

```text
.
├── client/          # React + Vite SPA (Web & Capacitor mobile builds)
├── blog/            # Next.js editorial frontend
├── android/         # Native Android project & custom Capacitor plugins
├── desktop/         # Electron desktop wrapper
├── routes/          # Express REST API routes
├── models/          # Mongoose schemas
├── services/        # Push notifications, presence, media & portal services
├── sockets/         # Socket.IO handlers & LiveKit voice room signaling
├── middleware/      # Auth, validation, upload & security middleware
├── utils/           # Media optimization, R2 config, audit logging
└── server.js        # Backend entry point
```

## Local Development

### Prerequisites

- Node.js `20.x`
- MongoDB (local or Atlas)
- Redis (optional for single-node dev, required for multi-worker cluster)
- Cloudflare R2 / S3-compatible bucket (optional for media uploads)

### Setup

1. **Install dependencies:**
   ```bash
   npm install
   npm install --prefix client --legacy-peer-deps
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` in the repository root and fill in your credentials (`MONGODB_URI`, `JWT_SECRET`, `R2_*`, `LIVEKIT_*`, `GOOGLE_*`, `FIREBASE_*`).

3. **Run backend and frontend:**
   ```bash
   # Terminal 1 — API & Socket.IO server
   npm run dev

   # Terminal 2 — React client
   npm run dev --prefix client
   ```

4. **Android signing (local builds):**
   Create `android/keystore.properties` (gitignored) with:
   ```properties
   storeFile=my-release-key.keystore
   storePassword=YOUR_STORE_PASSWORD
   keyAlias=YOUR_KEY_ALIAS
   keyPassword=YOUR_KEY_PASSWORD
   ```

## Author

Built and maintained by **Bilal Yılmaz** ([@nkohlei](https://github.com/nkohlei)).
