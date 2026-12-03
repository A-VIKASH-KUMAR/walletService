"""Transfer behavior tests against a tiny transactional cursor fake."""
from fastapi import HTTPException
from pydantic import ValidationError
import pytest

from main import TransferRequest, transfer


class FakeDatabase:
    def __init__(self):
        self.accounts = {
            "alice": {"owner_user_id": "alice-user", "balance_paise": 10_000},
            "bob": {"owner_user_id": "bob-user", "balance_paise": 2_000},
        }


class FakeCursor:
    def __init__(self, db):
        self.db = db
        self.rows = []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, *_):
        if exc_type:
            self.db.accounts = self.snapshot

    def execute(self, query, params):
        if query.startswith("SELECT account_id, owner_user_id"):
            self.snapshot = {key: value.copy() for key, value in self.db.accounts.items()}
            self.rows = [
                {"account_id": key, **self.db.accounts[key]}
                for key in params[0] if key in self.db.accounts
            ]
        elif query.startswith("UPDATE accounts SET balance_paise = balance_paise -"):
            amount, account = params
            self.db.accounts[account]["balance_paise"] -= amount
        elif query.startswith("UPDATE accounts SET balance_paise = balance_paise +"):
            amount, account = params
            self.db.accounts[account]["balance_paise"] += amount

    def fetchall(self):
        return self.rows


class FakeConnection:
    def __init__(self, db):
        self.db = db

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def cursor(self):
        return FakeCursor(self.db)


def test_transfer_moves_exact_amount(monkeypatch):
    db = FakeDatabase()
    monkeypatch.setattr("main.connect", lambda: FakeConnection(db))
    result = transfer(TransferRequest(from_account_id="alice", to_account_id="bob", amount_paise=3_500), user_id="alice-user")
    assert result["from_balance_paise"] == 6_500
    assert result["to_balance_paise"] == 5_500
    assert sum(a["balance_paise"] for a in db.accounts.values()) == 12_000


def test_transfer_refuses_to_overdraw(monkeypatch):
    db = FakeDatabase()
    monkeypatch.setattr("main.connect", lambda: FakeConnection(db))
    with pytest.raises(HTTPException) as error:
        transfer(TransferRequest(from_account_id="alice", to_account_id="bob", amount_paise=10_001), user_id="alice-user")
    assert error.value.status_code == 409
    assert db.accounts["alice"]["balance_paise"] == 10_000
    assert db.accounts["bob"]["balance_paise"] == 2_000


def test_transfer_cannot_be_sent_from_another_users_wallet(monkeypatch):
    db = FakeDatabase()
    monkeypatch.setattr("main.connect", lambda: FakeConnection(db))
    with pytest.raises(HTTPException) as error:
        transfer(TransferRequest(from_account_id="bob", to_account_id="alice", amount_paise=100), user_id="alice-user")
    assert error.value.status_code == 403
    assert db.accounts["alice"]["balance_paise"] == 10_000
    assert db.accounts["bob"]["balance_paise"] == 2_000


def test_transfer_requires_positive_amount():
    with pytest.raises(ValidationError):
        TransferRequest(from_account_id="alice", to_account_id="bob", amount_paise=0)
