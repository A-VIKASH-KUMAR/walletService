from __future__ import annotations

import hashlib
import hmac
import os
import re
import secrets
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import jwt
import psycopg
from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field, field_validator
from psycopg.rows import dict_row

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://postgres:password@localhost:5432/wallet")
JWT_SECRET = os.getenv("JWT_SECRET", "local-development-secret-change-before-deploying")
TOKEN_HOURS = int(os.getenv("TOKEN_HOURS", "12"))


def connect():
    return psycopg.connect(DATABASE_URL, row_factory=dict_row)


def initialize_database() -> None:
    with connect() as connection, connection.cursor() as cursor:
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS users (
                user_id TEXT NOT NULL,
                email TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS accounts (
                account_id TEXT NOT NULL,
                owner_user_id TEXT,
                balance_paise BIGINT NOT NULL CHECK (balance_paise >= 0),
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """)
        cursor.execute("ALTER TABLE accounts ADD COLUMN IF NOT EXISTS owner_user_id TEXT")


@asynccontextmanager
async def lifespan(_: FastAPI):
    initialize_database()
    yield


app = FastAPI(title="Pocket Wallet API", version="1.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "http://localhost:5173").split(","),
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
security = HTTPBearer(auto_error=False)


class RegisterRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=10, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        value = value.strip().lower()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter a valid email address")
        return value


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        value = value.strip().lower()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter a valid email address")
        return value


class MoneyRequest(BaseModel):
    amount_paise: int = Field(gt=0, le=9_000_000_000_000_000)


class TransferRequest(MoneyRequest):
    from_account_id: str = Field(min_length=1, max_length=100)
    to_account_id: str = Field(min_length=1, max_length=100)


def password_digest(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    derived = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${salt.hex()}${derived.hex()}"


def password_matches(password: str, stored: str) -> bool:
    try:
        algorithm, salt_hex, digest_hex = stored.split("$", 2)
        if algorithm != "scrypt":
            return False
        candidate = password_digest(password, bytes.fromhex(salt_hex)).split("$", 2)[2]
        return hmac.compare_digest(candidate, digest_hex)
    except (ValueError, TypeError):
        return False


def create_token(user_id: str) -> str:
    now = datetime.now(timezone.utc)
    return jwt.encode(
        {"sub": user_id, "iat": now, "exp": now + timedelta(hours=TOKEN_HOURS)},
        JWT_SECRET,
        algorithm="HS256",
    )


def get_current_user(credentials: HTTPAuthorizationCredentials | None = Depends(security)) -> str:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="Sign in to continue", headers={"WWW-Authenticate": "Bearer"})
    try:
        payload = jwt.decode(credentials.credentials, JWT_SECRET, algorithms=["HS256"])
        user_id = payload.get("sub")
        if not isinstance(user_id, str) or not user_id:
            raise ValueError("Missing subject")
    except (jwt.InvalidTokenError, ValueError):
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.", headers={"WWW-Authenticate": "Bearer"})
    return user_id


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/auth/register", status_code=status.HTTP_201_CREATED)
def register(request: RegisterRequest):
    user_id = str(uuid4())
    with connect() as connection, connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (request.email,))
        cursor.execute("SELECT user_id FROM users WHERE email = %s", (request.email,))
        if cursor.fetchone() is not None:
            raise HTTPException(status_code=409, detail="An account with this email already exists")
        cursor.execute(
            "INSERT INTO users (user_id, email, password_hash) VALUES (%s, %s, %s)",
            (user_id, request.email, password_digest(request.password)),
        )
    return {"access_token": create_token(user_id), "token_type": "bearer", "user": {"user_id": user_id, "email": request.email}}


@app.post("/auth/login")
def login(request: LoginRequest):
    with connect() as connection, connection.cursor() as cursor:
        cursor.execute("SELECT user_id, email, password_hash FROM users WHERE email = %s", (request.email,))
        user = cursor.fetchone()
    if user is None or not password_matches(request.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Email or password is incorrect")
    return {"access_token": create_token(user["user_id"]), "token_type": "bearer", "user": {"user_id": user["user_id"], "email": user["email"]}}


@app.get("/auth/me")
def read_current_user(user_id: str = Depends(get_current_user)):
    with connect() as connection, connection.cursor() as cursor:
        cursor.execute("SELECT user_id, email FROM users WHERE user_id = %s", (user_id,))
        user = cursor.fetchone()
    if user is None:
        raise HTTPException(status_code=401, detail="User session is no longer valid")
    return user


@app.post("/accounts", status_code=status.HTTP_201_CREATED)
def create_account(user_id: str = Depends(get_current_user)):
    account_id = str(uuid4())
    with connect() as connection, connection.cursor() as cursor:
        cursor.execute(
            "INSERT INTO accounts (account_id, owner_user_id, balance_paise) VALUES (%s, %s, 0)",
            (account_id, user_id),
        )
    return {"account_id": account_id, "balance_paise": 0}


@app.get("/accounts")
def list_accounts(user_id: str = Depends(get_current_user)):
    with connect() as connection, connection.cursor() as cursor:
        cursor.execute(
            "SELECT account_id, balance_paise, created_at FROM accounts WHERE owner_user_id = %s ORDER BY created_at, account_id",
            (user_id,),
        )
        return cursor.fetchall()


@app.get("/accounts/recipients")
def list_recipients(user_id: str = Depends(get_current_user)):
    with connect() as connection, connection.cursor() as cursor:
        cursor.execute(
            "SELECT account_id FROM accounts WHERE owner_user_id <> %s ORDER BY created_at DESC",
            (user_id,),
        )
        return cursor.fetchall()


@app.get("/accounts/{account_id}")
def read_balance(account_id: str, user_id: str = Depends(get_current_user)):
    with connect() as connection, connection.cursor() as cursor:
        cursor.execute(
            "SELECT account_id, balance_paise FROM accounts WHERE account_id = %s AND owner_user_id = %s",
            (account_id, user_id),
        )
        row = cursor.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Account not found")
    return row


@app.post("/accounts/{account_id}/deposit")
def deposit(account_id: str, request: MoneyRequest, user_id: str = Depends(get_current_user)):
    with connect() as connection, connection.cursor() as cursor:
        cursor.execute(
            "UPDATE accounts SET balance_paise = balance_paise + %s WHERE account_id = %s AND owner_user_id = %s RETURNING balance_paise",
            (request.amount_paise, account_id, user_id),
        )
        row = cursor.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Account not found")
        balance = row["balance_paise"]
    return {"account_id": account_id, "balance_paise": balance}


@app.post("/transfers")
def transfer(request: TransferRequest, user_id: str = Depends(get_current_user)):
    if request.from_account_id == request.to_account_id:
        raise HTTPException(status_code=400, detail="Choose two different accounts")
    account_ids = sorted((request.from_account_id, request.to_account_id))
    with connect() as connection, connection.cursor() as cursor:
        cursor.execute(
            "SELECT account_id, owner_user_id, balance_paise FROM accounts WHERE account_id = ANY(%s) ORDER BY account_id FOR UPDATE",
            (account_ids,),
        )
        accounts = {row["account_id"]: row for row in cursor.fetchall()}
        sender = accounts.get(request.from_account_id)
        recipient = accounts.get(request.to_account_id)
        if sender is None or recipient is None:
            raise HTTPException(status_code=404, detail="Account not found")
        if sender["owner_user_id"] != user_id:
            raise HTTPException(status_code=403, detail="You can only send money from your own wallet")
        if sender["balance_paise"] < request.amount_paise:
            raise HTTPException(status_code=409, detail="Insufficient funds")
        cursor.execute("UPDATE accounts SET balance_paise = balance_paise - %s WHERE account_id = %s", (request.amount_paise, request.from_account_id))
        cursor.execute("UPDATE accounts SET balance_paise = balance_paise + %s WHERE account_id = %s", (request.amount_paise, request.to_account_id))
        sender_balance = sender["balance_paise"] - request.amount_paise
        recipient_balance = recipient["balance_paise"] + request.amount_paise
    return {
        "from_account_id": request.from_account_id,
        "to_account_id": request.to_account_id,
        "amount_paise": request.amount_paise,
        "from_balance_paise": sender_balance,
        "to_balance_paise": recipient_balance,
    }
