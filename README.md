# Mem.ai — AI-Powered Personal Knowledge Management System

A modern, fast, and extensible second-brain web application built with React, TypeScript, Tailwind CSS, Express.js (ESM), and PostgreSQL (`pgvector`).

## Phase 1: Web Application

### Prerequisites
- Node.js 22+ (tested on v26)
- Docker & Docker Compose (for PostgreSQL + `pgvector`)
- OpenSSL (for generating local secrets)

### Quick Start

1. **Create local environment files:**
   ```bash
   cp .env.example .env
   cp .env.example backend/.env
   ```

2. **Replace every `CHANGE_ME` value before starting the backend.** Generate three independent secrets by running this command three times:
   ```bash
   openssl rand -hex 32
   ```
   - Use one value as `POSTGRES_PASSWORD` in the project `.env` and as the password in `DATABASE_URL` in both environment files.
   - Use the other two values for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` in `backend/.env`.
   - Keep `.env` and `backend/.env` private. Never commit them or paste their contents into issues or chat.

3. **Start PostgreSQL (`pgvector`):**
   ```bash
   docker compose up -d
   ```

4. **Install & run Backend:**
   ```bash
   cd backend
   npm install
   npx prisma generate
   npx prisma migrate dev
   npm run dev
   ```

5. **Install & run Frontend:**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

### Production environment security

The Docker Compose backend runs with `NODE_ENV=production`. Production startup rejects placeholder or weak JWT secrets, identical JWT secrets, and database URLs with placeholder or weak passwords. Compose also requires `POSTGRES_PASSWORD` to be set explicitly; there is no development-password fallback. Configure `CORS_ORIGIN` for the actual frontend origin before exposing the service.
