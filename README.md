# Mem.ai Clone

A self-hostable, AI-ready personal knowledge management app for building a connected second brain. Create and organize notes, connect ideas, search your knowledge, and keep your data in your own database.

> **Project status:** Active development. The web application runs locally with Docker Compose or as separate frontend/backend development servers. This is an independent project and is not affiliated with or endorsed by Mem.

## Contents

- [Overview](#overview)
- [Features](#features)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Requirements](#requirements)
- [Quick start: Docker](#quick-start-docker)
- [Local development](#local-development)
- [Environment configuration](#environment-configuration)
- [Useful commands](#useful-commands)
- [Security notes](#security-notes)
- [Troubleshooting](#troubleshooting)
- [Roadmap](#roadmap)
- [Contributing](#contributing)

## Overview

Mem.ai Clone is a full-stack knowledge management application built around a React web client, an Express API, and PostgreSQL. The codebase is organized as two applications:

- `frontend/` — React single-page application.
- `backend/` — Express REST API, Prisma data layer, and file handling.

The backend exposes versioned endpoints under `/api/v1`. PostgreSQL is run with the `pgvector` image so the data layer can support vector-based knowledge features as they are configured.

## Features

The current codebase includes:

- **Authentication** — registration and login with password hashing, short-lived access cookies, and rotating refresh tokens.
- **Notes** — create, edit, delete, autosave, and version history.
- **Organization** — tags, folders, and collections.
- **Knowledge connections** — note backlinks and a graph view.
- **Attachments** — upload and local file storage.
- **Search** — full-text note search.
- **Productivity UI** — command palette and rich-text editing.
- **AI integration foundation** — provider configuration for optional AI capabilities. The app can run with `AI_PROVIDER=none`; configure a supported provider and its credentials to enable provider-backed functionality.

Some capabilities and integrations are still under active development. The roadmap below is not a promise that unfinished features are already available.

## Tech stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite 6 |
| Styling and UI | Tailwind CSS 3.4, Lucide React |
| Editor | TipTap |
| Client state and data | Zustand, TanStack Query |
| Routing | React Router |
| Backend | Node.js 22+, Express 4, TypeScript, ES modules |
| Validation and logging | Zod, Pino |
| Database | PostgreSQL 16 with pgvector |
| ORM and migrations | Prisma 6 |
| Authentication | JWT, HttpOnly cookies, bcrypt |
| Deployment | Docker, Docker Compose, Nginx |

## Architecture

```text
Browser
  |
  | HTTP
  v
Frontend (React + Vite / Nginx)
  |
  | /api/* proxy
  v
Backend (Express, port 4000)
  |
  v
PostgreSQL 16 + pgvector

Backend
  |
  +---- Local attachment storage (/app/uploads)
  |
  +---- Optional AI provider integrations
```

In the Docker setup, Nginx serves the built frontend and proxies `/api/` requests to the backend service. The backend runs Prisma migrations on container startup.

## Requirements

For Docker deployment:

- Docker Desktop (Windows/macOS) or Docker Engine with the Compose plugin (Linux).
- Git.

For development without a containerized frontend/backend:

- Node.js 22 or newer.
- npm.
- Docker, to run PostgreSQL with pgvector.
- OpenSSL, to generate strong secrets.

## Quick start: Docker

These steps run the full application locally.

### 1. Clone the repository

```bash
git clone https://github.com/Supanusan/Mem-clone.git
cd Mem-clone
```

To use the current development branch:

```bash
git switch fix/security-and-stability
git pull origin fix/security-and-stability
```

### 2. Create environment files

From the repository root:

```bash
cp .env.example .env
cp .env.example backend/.env
```

On Windows PowerShell, use:

```powershell
Copy-Item .env.example .env
Copy-Item .env.example backend/.env
```

### 3. Generate secrets

Generate three different random values:

```bash
openssl rand -hex 32
```

Run the command three times. Configure:

1. The first value as `POSTGRES_PASSWORD` in the root `.env` file.
2. The same database password in the `DATABASE_URL` password field in both `.env` and `backend/.env`.
3. The second value as `JWT_ACCESS_SECRET` in `backend/.env`.
4. The third value as `JWT_REFRESH_SECRET` in `backend/.env`.

The JWT secrets must be different from each other. Replace every `CHANGE_ME` placeholder. Do not commit either environment file.

### 4. Build and start the application

```bash
docker compose --profile full build
docker compose --profile full up -d
```

Docker Compose starts PostgreSQL, the backend, and the Nginx frontend. Wait until PostgreSQL reports healthy and the other containers are running.

### 5. Open the app

Open:

**http://localhost:8080**

The default Compose port bindings listen on localhost only. This is intentional: the provided configuration is for local use, not direct public exposure.

### 6. Check container status and logs

```bash
docker compose --profile full ps
docker compose --profile full logs -f
```

Stop the application:

```bash
docker compose --profile full down
```

Your database and uploaded files are stored in named Docker volumes. The `down` command does not delete those volumes.

> **Warning:** `docker compose down -v` deletes the named volumes, including the local database and uploaded files. Use it only when you intentionally want to erase that data.

## Local development

Use this workflow when you want Vite hot reload and the backend development server.

### 1. Configure environment

Create the root and backend environment files as described in [Environment configuration](#environment-configuration). For local development, the backend's `DATABASE_URL` should point to the host-mapped PostgreSQL port, normally `localhost:5433`.

### 2. Start PostgreSQL

From the repository root:

```bash
docker compose up -d postgres
```

### 3. Install backend dependencies and prepare the database

In a terminal:

```bash
cd backend
npm install
npx prisma generate
npx prisma migrate dev
npm run dev
```

The API listens on port `4000` by default.

### 4. Install and run the frontend

In a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Vite normally serves the development frontend at **http://localhost:5173**.

Keep both development servers and PostgreSQL running while using the app.

## Environment configuration

The repository contains `.env.example` as a template. The root `.env` is used for Docker Compose variable substitution. The backend loads its own `backend/.env` file when running directly.

Important variables:

| Variable | Purpose |
|---|---|
| `POSTGRES_USER` | PostgreSQL username |
| `POSTGRES_PASSWORD` | PostgreSQL password; set a strong unique value |
| `POSTGRES_DB` | Database name |
| `POSTGRES_PORT` | Host port mapped to PostgreSQL (default `5433`) |
| `PORT` | Backend host port (default `4000`) |
| `DATABASE_URL` | Prisma PostgreSQL connection string |
| `CORS_ORIGIN` | Allowed frontend origin(s), comma-separated |
| `JWT_ACCESS_SECRET` | Secret used to sign access tokens |
| `JWT_REFRESH_SECRET` | Separate secret used to sign refresh tokens |
| `JWT_ACCESS_EXPIRES_IN` | Access-token lifetime (example: `15m`) |
| `JWT_REFRESH_EXPIRES_IN` | Refresh-token lifetime (example: `7d`) |
| `STORAGE_PROVIDER` | Attachment storage provider (default: `local`) |
| `STORAGE_LOCAL_DIR` | Local attachment directory |
| `MAX_FILE_SIZE_MB` | Maximum attachment size in MB |
| `AI_PROVIDER` | AI provider selection; `none` disables provider-backed AI |
| `OPENAI_API_KEY` | Optional OpenAI credential |
| `GEMINI_API_KEY` | Optional Gemini credential |
| `OLLAMA_BASE_URL` | Optional Ollama server URL |
| `AI_CHAT_MODEL` | Optional chat model identifier |
| `AI_EMBEDDING_MODEL` | Optional embedding model identifier |

See [`.env.example`](.env.example) for the complete list and defaults.

For Docker, set `CORS_ORIGIN` to the exact origin(s) you use to access the frontend. If you change the frontend port or hostname, update this value accordingly.

## Useful commands

Run these from the relevant application directory.

### Frontend

```bash
npm run dev        # Start Vite development server
npm run build      # Type-check and create production build
npm run typecheck  # Run TypeScript checks
npm test           # Run frontend tests
```

### Backend

```bash
npm run dev        # Start backend in watch mode
npm run build      # Compile TypeScript
npm run typecheck  # Run TypeScript checks
npm test           # Run backend tests
npx prisma generate
npx prisma migrate dev
```

## Security notes

- Never commit `.env`, `backend/.env`, API keys, database passwords, or JWT secrets.
- Use unique, randomly generated JWT secrets. Do not reuse the database password as a JWT secret.
- Authentication tokens are delivered through HttpOnly cookies; the API does not need the access token exposed to frontend JavaScript.
- Keep the default Docker port bindings on localhost unless you have deliberately configured a secure deployment.
- Before making the app accessible over the internet, configure HTTPS, secure cookies, production CORS origins, firewall rules, backups, monitoring, and a deployment-specific secret-management process.
- Do not treat a successful local Docker run as proof that the system is ready for public production use.

## Troubleshooting

### Port is already in use

Change the relevant host port in the root `.env` file:

- `POSTGRES_PORT` for PostgreSQL.
- `PORT` for the backend.
- `FRONTEND_PORT` for the Docker frontend.

Update `DATABASE_URL`, `CORS_ORIGIN`, or the browser URL where applicable so they match the new ports.

### Backend cannot connect to PostgreSQL

- Check that the database container is healthy: `docker compose ps`.
- Confirm the username, password, database name, and port in the connection string.
- When running the backend directly on your machine, use `localhost` and the mapped PostgreSQL port.
- When running inside Docker Compose, the backend connects to the database service using the hostname `postgres` and container port `5432`.

### Browser requests fail with a CORS error

Check that `CORS_ORIGIN` contains the exact frontend origin, including scheme and port. Separate multiple origins with commas.

### Frontend loads but API requests fail

Check that the backend container is running and inspect its logs:

```bash
docker compose --profile full logs backend
```

## Roadmap

The project is being developed incrementally. Current direction:

- [x] Web application foundation
- [x] Dockerized frontend, backend, and PostgreSQL development deployment
- [x] Core note-taking and organization workflows
- [x] Authentication using HttpOnly cookies and refresh-token rotation
- [ ] Complete production security and deployment hardening
- [ ] Desktop application
- [ ] Mobile application
- [ ] MCP integration

Roadmap items may change as development progresses.

## Contributing

Contributions, bug reports, and practical suggestions are welcome.

1. Open an issue describing the bug or proposed change.
2. For code changes, create a focused branch.
3. Include tests or clear reproduction steps where appropriate.
4. Avoid committing secrets, generated build output, local databases, or uploaded user data.

## License

No license has been specified yet. Unless and until a license is added to this repository, all rights are reserved by the copyright holder. Do not assume the code is available for unrestricted reuse.
