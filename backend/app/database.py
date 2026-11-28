"""SQLite persistence with per-request connections and integer-money transactions."""

import hashlib
import os
import secrets
import sqlite3
from contextlib import contextmanager
from pathlib import Path


DATABASE = Path(os.environ.get("DATABASE_PATH", Path(__file__).resolve().parents[2] / "data" / "workbench.sqlite3"))


@contextmanager
def connection():
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DATABASE, timeout=15)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def initialize():
    with connection() as db:
        db.execute("PRAGMA journal_mode = WAL")
        db.executescript("""
            CREATE TABLE IF NOT EXISTS accounts (
                id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL,
                cash_cents INTEGER NOT NULL DEFAULT 1000000 CHECK(cash_cents >= 0),
                realized_cents INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS watchlist (
                account_id TEXT NOT NULL REFERENCES accounts(id),
                symbol TEXT NOT NULL, PRIMARY KEY(account_id, symbol)
            );
            CREATE TABLE IF NOT EXISTS positions (
                account_id TEXT NOT NULL REFERENCES accounts(id), symbol TEXT NOT NULL,
                quantity INTEGER NOT NULL CHECK(quantity >= 0),
                cost_cents INTEGER NOT NULL CHECK(cost_cents >= 0),
                PRIMARY KEY(account_id, symbol)
            );
            CREATE TABLE IF NOT EXISTS orders (
                id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
                idem_key TEXT NOT NULL, request_hash TEXT NOT NULL,
                symbol TEXT NOT NULL, side TEXT NOT NULL, quantity INTEGER NOT NULL,
                price_cents INTEGER NOT NULL, created_at TEXT NOT NULL,
                UNIQUE(account_id, idem_key)
            );
            CREATE TABLE IF NOT EXISTS threads (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                account_id TEXT NOT NULL REFERENCES accounts(id),
                symbol TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS comments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                thread_id INTEGER NOT NULL REFERENCES threads(id),
                account_id TEXT NOT NULL REFERENCES accounts(id),
                body TEXT NOT NULL, created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS reports (
                thread_id INTEGER NOT NULL REFERENCES threads(id),
                account_id TEXT NOT NULL REFERENCES accounts(id),
                created_at TEXT NOT NULL, PRIMARY KEY(thread_id, account_id)
            );
        """)


def account_for_token(token):
    if not token or len(token) > 128:
        return None
    digest = hashlib.sha256(token.encode()).hexdigest()
    with connection() as db:
        row = db.execute("SELECT id FROM accounts WHERE token_hash=?", (digest,)).fetchone()
    return row["id"] if row else None


def create_account():
    token = secrets.token_urlsafe(32)
    account_id = secrets.token_hex(12)
    with connection() as db:
        db.execute("INSERT INTO accounts(id,token_hash) VALUES (?,?)",
                   (account_id, hashlib.sha256(token.encode()).hexdigest()))
    return account_id, token
