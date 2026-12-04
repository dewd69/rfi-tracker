# RFI Tracker — Road Layer Progress Monitor

Request for Inspection (RFI) workflow and chainage-based layer progression tracker for highway construction (`Embankment → Subgrade → GSB → WMM → DBM → BC`). Chainages are stored as integer metres (`12+300` = `12300`).

## Stack & Rationale

- **PostgreSQL 16**: Enforces relational integrity, range overlap checks, and transactional approval rules across chainage intervals.
- **Node.js 20 + Express (ES Modules)**: Lightweight REST API with native `--watch` support and minimal overhead.
- **React 18 + Vite**: Fast HMR development server and clean component state for interactive chainage strip maps and RFI forms.
- **Docker Compose**: Single-command reproducible stack (`db`, `backend`, `frontend`) with health-checked startup ordering.
- **Jest + Supertest**: Fast unit and HTTP integration tests for backend validation and workflow rules.

## How to Run

1. Optional: copy environment defaults:
   ```bash
   cp .env.example .env