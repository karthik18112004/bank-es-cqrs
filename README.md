# Bank Account Management System — Event Sourcing & CQRS

A fully functional bank account management REST API built with **Node.js**, **PostgreSQL**, **Event Sourcing**, and **CQRS** (Command Query Responsibility Segregation). Fully containerized with Docker.

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────┐
│                   REST API Layer                    │
│         Command Endpoints | Query Endpoints         │
└──────────────┬──────────────────────┬───────────────┘
               │                      │
    ┌──────────▼──────────┐  ┌────────▼──────────────┐
    │  Command Handlers   │  │    Query Handlers     │
    │ (Write Side/CQRS)   │  │  (Read Side/CQRS)     │
    └──────────┬──────────┘  └────────┬──────────────┘
               │                      │
    ┌──────────▼──────────┐  ┌────────▼──────────────┐
    │    Event Store      │  │   Read Model (DB)     │
    │  (events table)     │  │ account_summaries     │
    │  (snapshots table)  │  │ transaction_history   │
    └─────────────────────┘  └───────────────────────┘
               │
    ┌──────────▼──────────┐
    │     Projectors      │
    │ (sync after commit) │
    └─────────────────────┘
```

### Key Patterns

- **Event Sourcing**: All state changes stored as immutable events in the `events` table
- **CQRS**: Commands (writes) and queries (reads) are completely separated
- **Projections**: Read models are built by replaying events; updated synchronously after each commit
- **Snapshotting**: Every 50 events, a snapshot is saved to speed up aggregate loading
- **Idempotency**: Duplicate `transactionId` values are rejected to prevent double-processing
- **Time Travel**: Reconstruct account state at any historical timestamp

---

## Quick Start

### 1. Clone and configure

```bash
git clone <repo>
cd bank-es-cqrs
cp .env.example .env
# Edit .env as needed
```

### 2. Start with Docker Compose

```bash
docker-compose up --build
```

All services will start. The database schema is automatically created on first run via `seeds/001_schema.sql`.

The API will be available at: `http://localhost:8080`

---

## API Endpoints

### Commands (Write Side)

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/accounts` | Create a new bank account |
| POST | `/api/accounts/:id/deposit` | Deposit money |
| POST | `/api/accounts/:id/withdraw` | Withdraw money |
| POST | `/api/accounts/:id/close` | Close account (balance must be 0) |

### Queries (Read Side)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/accounts/:id` | Get current account state (from projection) |
| GET | `/api/accounts/:id/events` | Get full event stream (audit log) |
| GET | `/api/accounts/:id/balance-at/:timestamp` | Time-travel: balance at a point in time |
| GET | `/api/accounts/:id/transactions` | Paginated transaction history |

### Projection Admin

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/projections/rebuild` | Rebuild all projections from events |
| GET | `/api/projections/status` | View projection health/lag |

### Health Check

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/health` | Health check |

---

## Example Usage

### Create an Account
```bash
curl -X POST http://localhost:8080/api/accounts \
  -H "Content-Type: application/json" \
  -d '{"accountId":"acc-001","ownerName":"Alice","initialBalance":0,"currency":"USD"}'
```

### Deposit Money
```bash
curl -X POST http://localhost:8080/api/accounts/acc-001/deposit \
  -H "Content-Type: application/json" \
  -d '{"amount":100.00,"description":"Initial deposit","transactionId":"tx-001"}'
```

### Withdraw Money
```bash
curl -X POST http://localhost:8080/api/accounts/acc-001/withdraw \
  -H "Content-Type: application/json" \
  -d '{"amount":50.00,"description":"ATM","transactionId":"tx-002"}'
```

### Get Account State
```bash
curl http://localhost:8080/api/accounts/acc-001
```

### Time Travel Query
```bash
curl "http://localhost:8080/api/accounts/acc-001/balance-at/2026-02-27T12:00:00Z"
```

### Paginated Transactions
```bash
curl "http://localhost:8080/api/accounts/acc-001/transactions?page=1&pageSize=10"
```

---

## Database Schema

### Event Store
- **`events`** — Immutable event log (append-only)
- **`snapshots`** — Periodic snapshots (every 50 events per aggregate)

### Read Models (Projections)
- **`account_summaries`** — Current account state (balance, status, owner)
- **`transaction_history`** — All deposits/withdrawals
- **`projection_metadata`** — Tracks projection processing state

---

## Environment Variables

| Variable | Description | Example |
|----------|-------------|---------|
| `API_PORT` | Port for the application server | `8080` |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://user:pass@db:5432/bank_db` |
| `DB_USER` | Database username | `user` |
| `DB_PASSWORD` | Database password | `password` |
| `DB_NAME` | Database name | `bank_db` |

---

## Project Structure

```
bank-es-cqrs/
├── src/
│   ├── index.js                    # App entry point
│   ├── db.js                       # PostgreSQL connection pool
│   ├── eventStore.js               # Event sourcing core
│   ├── projections.js              # Read model projectors
│   ├── routes.js                   # Express routes
│   ├── commands/
│   │   └── accountCommands.js      # Command handlers
│   └── queries/
│       └── accountQueries.js       # Query handlers
├── seeds/
│   └── 001_schema.sql              # Database schema
├── Dockerfile
├── docker-compose.yml
├── .env.example
├── submission.json
├── package.json
└── README.md
```

---

## Design Decisions

- **Synchronous projections**: Projections are updated within the same transaction as event storage, ensuring strong consistency for this project. In production, use async messaging (Kafka/RabbitMQ).
- **Snapshotting threshold**: Set at 50 events per aggregate. Snapshots are stored as JSONB in PostgreSQL.
- **Idempotent projections**: The `ON CONFLICT DO NOTHING/UPDATE` pattern ensures replaying events doesn't corrupt read models.
- **Transaction IDs**: Prevent duplicate command processing by tracking processed transaction IDs in aggregate state.
