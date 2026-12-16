# Mem.ai — AI-Powered Personal Knowledge Management System

A modern, fast, and extensible second-brain web application built with React, TypeScript, Tailwind CSS, Express.js (ESM), and PostgreSQL (`pgvector`).

## Phase 1: Web Application

### Prerequisites
- Node.js 22+ (tested on v26)
- Docker & Docker Compose (for PostgreSQL + `pgvector`)

### Quick Start

1. **Configure environment variables:**
   ```bash
   cp .env.example .env
   cp .env.example backend/.env
   ```
2. **Start PostgreSQL (`pgvector`):**
   ```bash
   docker compose up -d
   ```
3. **Install & run Backend:**
   ```bash
   cd backend
   npm install
   npx prisma generate
   npx prisma migrate dev
   npm run dev
   ```
4. **Install & run Frontend:**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
