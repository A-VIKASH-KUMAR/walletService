# Pocket Wallet

A small wallet service with a FastAPI backend, PostgreSQL storage, and a React interface. Users register and sign in with an email and password; authenticated API requests use short lived JWT bearer tokens. Wallet balances are integer paise and transfers run inside one PostgreSQL transaction, locking both accounts in a consistent order.



Open the wallet at [http://localhost:5173](http://localhost:5173). The API docs are at [http://localhost:8000/docs](http://localhost:8000/docs). The API connects to PostgreSQL on localhost:5432 (the host's local server, not a Compose container). Stop with `docker compose down`.

For local development, Compose uses a development-only JWT secret. Before exposing the service, provide a long random `JWT_SECRET` through the environment.

## Tests

```sh
cd backend
python -m pip install -r requirements.txt
python -m pytest
```

Tests cover a successful transfer, a rejected overdraw, account ownership, and positive amount validation.

## API

- `POST /auth/register` — create a user with `{ "email": "you@example.com", "password": "at-least-10-characters" }`.
- `POST /auth/login` — exchange credentials for a JWT bearer token.
- `GET /auth/me` — read the authenticated user profile.
- `POST /accounts` — create a zero-balance wallet for the signed-in user.
- `GET /accounts` — list the signed-in user's wallets and balances.
- `GET /accounts/recipients` — list account IDs owned by other users.
- `GET /accounts/{account_id}` — read an owned account balance.
- `POST /accounts/{account_id}/deposit` — deposit `{ "amount_paise": 1500 }` to an owned account.
- `POST /transfers` — transfer `{ "from_account_id": "…", "to_account_id": "…", "amount_paise": 500 }` from an owned wallet to another account.

Protected routes expect `Authorization: Bearer <access_token>`. Passwords are stored as salted scrypt hashes, not as plain text. Money is represented in integer paise; 100 paise equals ₹1. Transfers that would overdraw the sender return HTTP 409 without changing either balance.

## Design notes

The schema declares no foreign keys or indexes. Queries use parameterized SQL through psycopg. Account IDs and user IDs are UUIDs; the database does not declare uniqueness constraints or indexes, per the schema requirement. Duplicate email registration is serialized with a PostgreSQL advisory transaction lock.

## One thing I'd change

For a production version, I'd use an append-only transaction ledger and add idempotency keys. That gives transfers a durable audit trail and makes safe retries straightforward.
# walletService

# Run frontend
```sh
cd  frontend
npm run dev
```

## Run it (fronend and backend need local postgres server to be setup)

Requires Docker Compose. From the project root, run:

```sh
docker compose up
go to http://localhost:5173 for frontend
backend will e running on http://0.0.0.0:8000
```