import hashlib
import hmac
import os
import shutil
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from .finance import calculate_financing
from .validators import clean_cpf, is_valid_cpf


def _hash_password(password: str, salt: bytes | None = None) -> str:
    s = salt or os.urandom(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=s, n=16384, r=8, p=1, dklen=64)
    return f"{s.hex()}:{derived.hex()}"


def _verify_password(password: str, stored: str) -> bool:
    try:
        salt_hex, expected_hex = stored.split(":", 1)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(expected_hex)
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=64)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


class DatabaseManager:
    def __init__(self, db_path: str | Path | None = None):
        base_dir = Path(__file__).resolve().parent.parent
        data_dir = base_dir / "data"
        data_dir.mkdir(parents=True, exist_ok=True)
        self.backup_dir = data_dir / "backups"
        self.backup_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = Path(db_path) if db_path else (data_dir / "crediario_desktop.db")
        self.conn = sqlite3.connect(self.db_path)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON;")
        self._init_schema()
        self._seed_if_empty()

    def _init_schema(self) -> None:
        self.conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS admin_config (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                password_hash TEXT NOT NULL,
                store_name TEXT NOT NULL DEFAULT 'CrediCell Celulares',
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS devices (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                brand TEXT NOT NULL,
                storage TEXT NOT NULL,
                color TEXT NOT NULL,
                cash_price REAL NOT NULL,
                cost_price REAL NOT NULL DEFAULT 0,
                stock_qty INTEGER NOT NULL DEFAULT 0,
                photo_path TEXT,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS clients (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                full_name TEXT NOT NULL,
                cpf TEXT NOT NULL UNIQUE,
                phone TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS contracts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                contract_code TEXT NOT NULL UNIQUE,
                client_id INTEGER NOT NULL REFERENCES clients(id),
                device_id INTEGER NOT NULL REFERENCES devices(id),
                device_snapshot_name TEXT NOT NULL,
                device_price REAL NOT NULL,
                cost_price REAL NOT NULL,
                down_payment REAL NOT NULL,
                financed_principal REAL NOT NULL,
                interest_rate REAL NOT NULL,
                interest_method TEXT NOT NULL,
                rate_mode TEXT NOT NULL DEFAULT 'monthly',
                interest_amount REAL NOT NULL,
                financed_total REAL NOT NULL,
                total_client_pays REAL NOT NULL,
                estimated_profit REAL NOT NULL,
                installments_count INTEGER NOT NULL,
                installment_value REAL NOT NULL,
                first_due_date TEXT NOT NULL,
                payment_method TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS installments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
                installment_number INTEGER NOT NULL,
                amount REAL NOT NULL,
                paid_amount REAL NOT NULL DEFAULT 0,
                due_date TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pendente',
                paid_at TEXT,
                payment_method TEXT
            );
            CREATE TABLE IF NOT EXISTS payments_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                installment_id INTEGER NOT NULL REFERENCES installments(id) ON DELETE CASCADE,
                contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
                amount_paid REAL NOT NULL,
                payment_method TEXT NOT NULL,
                paid_at TEXT NOT NULL,
                receipt_code TEXT NOT NULL UNIQUE
            );
            CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                action TEXT NOT NULL,
                details TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        )
        self.conn.commit()

    def log_audit(self, action: str, details: str) -> None:
        now = datetime.now(timezone.utc).isoformat()
        self.conn.execute(
            "INSERT INTO audit_logs (action, details, created_at) VALUES (?, ?, ?)",
            (action, details, now),
        )
        self.conn.commit()

    def is_admin_configured(self) -> bool:
        row = self.conn.execute("SELECT id FROM admin_config WHERE id = 1").fetchone()
        return row is not None

    def setup_admin(self, password: str, store_name: str = "CrediCell Celulares") -> None:
        if len(password.strip()) < 4:
            raise ValueError("A senha deve ter pelo menos 4 caracteres.")
        if self.is_admin_configured():
            raise ValueError("Administrador já configurado.")
        now = datetime.now(timezone.utc).isoformat()
        self.conn.execute(
            "INSERT INTO admin_config (id, password_hash, store_name, updated_at) VALUES (1, ?, ?, ?)",
            (_hash_password(password.strip()), store_name.strip() or "CrediCell Celulares", now),
        )
        self.conn.commit()
        self.log_audit("CONFIGURACAO_ADMIN", "Senha administrativa inicial criada.")

    def verify_admin(self, password: str) -> bool:
        row = self.conn.execute("SELECT password_hash FROM admin_config WHERE id = 1").fetchone()
        if not row:
            return False
        ok = _verify_password(password.strip(), row["password_hash"])
        if ok:
            self.log_audit("LOGIN", "Acesso administrativo realizado.")
        return ok

    def create_backup(self) -> Path:
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        target = self.backup_dir / f"backup-crediario-{stamp}.db"
        self.conn.commit()
        shutil.copy2(self.db_path, target)
        self.log_audit("BACKUP", f"Cópia de segurança gerada: {target.name}")
        return target

    def add_device(
        self,
        name: str,
        brand: str,
        storage: str,
        color: str,
        cash_price: float,
        stock_qty: int,
        cost_price: float | None = None,
        photo_path: str | None = None,
    ) -> int:
        now = datetime.now(timezone.utc).isoformat()
        cost = cost_price if (cost_price and cost_price > 0) else round(cash_price * 0.72, 2)
        cur = self.conn.execute(
            """
            INSERT INTO devices (name, brand, storage, color, cash_price, cost_price, stock_qty, photo_path, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (name.strip(), brand.strip(), storage.strip(), color.strip(), cash_price, cost, stock_qty, photo_path, now),
        )
        self.conn.commit()
        self.log_audit("CADASTRO_APARELHO", f"{brand} {name} ({storage}) adicionado.")
        return int(cur.lastrowid)

    def add_client(self, full_name: str, cpf: str, phone: str) -> int:
        digits = clean_cpf(cpf)
        if not is_valid_cpf(digits):
            raise ValueError("CPF inválido.")
        dup = self.conn.execute("SELECT id FROM clients WHERE cpf = ?", (digits,)).fetchone()
        if dup:
            raise ValueError("Já existe um cliente cadastrado com este CPF.")
        now = datetime.now(timezone.utc).isoformat()
        cur = self.conn.execute(
            "INSERT INTO clients (full_name, cpf, phone, created_at) VALUES (?, ?, ?, ?)",
            (full_name.strip(), digits, phone.strip(), now),
        )
        self.conn.commit()
        self.log_audit("CADASTRO_CLIENTE", f"Cliente {full_name.strip()} cadastrado.")
        return int(cur.lastrowid)

    def create_contract(
        self,
        client_id: int,
        device_id: int,
        down_payment: float,
        installments_count: int,
        interest_rate: float,
        interest_method: str,
        first_due_date: str,
        payment_method: str,
        rate_mode: str = "monthly",
    ) -> str:
        device = self.conn.execute("SELECT * FROM devices WHERE id = ?", (device_id,)).fetchone()
        if not device or device["stock_qty"] < 1:
            raise ValueError("Aparelho indisponível em estoque.")

        calc = calculate_financing(
            device_price=device["cash_price"],
            down_payment=down_payment,
            installments_count=installments_count,
            interest_rate_percent=interest_rate,
            interest_method=interest_method,
            first_due_date=first_due_date,
            cost_price=device["cost_price"],
            rate_mode=rate_mode,
        )

        now = datetime.now(timezone.utc).isoformat()
        next_id = self.conn.execute("SELECT COALESCE(MAX(id), 0) + 1 FROM contracts").fetchone()[0]
        code = f"CRD-{datetime.now().year}-{next_id:04d}"
        snapshot = f"{device['name']} {device['storage']}"

        with self.conn:
            self.conn.execute("UPDATE devices SET stock_qty = stock_qty - 1 WHERE id = ? AND stock_qty >= 1", (device_id,))
            cur = self.conn.execute(
                """
                INSERT INTO contracts (
                    contract_code, client_id, device_id, device_snapshot_name, device_price, cost_price,
                    down_payment, financed_principal, interest_rate, interest_method, rate_mode,
                    interest_amount, financed_total, total_client_pays, estimated_profit,
                    installments_count, installment_value, first_due_date, payment_method, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    code,
                    client_id,
                    device_id,
                    snapshot,
                    calc.device_price,
                    calc.cost_price,
                    calc.down_payment,
                    calc.remaining_after_down_payment,
                    calc.interest_rate_percent,
                    calc.interest_method,
                    calc.rate_mode,
                    calc.interest_amount,
                    calc.financed_total,
                    calc.total_client_pays,
                    calc.estimated_profit,
                    calc.installments_count,
                    calc.installment_value,
                    first_due_date,
                    payment_method,
                    now,
                ),
            )
            contract_id = cur.lastrowid
            for item in calc.schedule:
                self.conn.execute(
                    "INSERT INTO installments (contract_id, installment_number, amount, due_date) VALUES (?, ?, ?, ?)",
                    (contract_id, item.installment_number, item.amount, item.due_date),
                )
        self.log_audit("NOVA_VENDA", f"Contrato {code} gerado ({snapshot}, {installments_count}x).")
        return code

    def register_installment_payment(
        self,
        installment_id: int,
        amount_paid: float,
        payment_method: str,
        paid_at: str | None = None,
        force_repay: bool = False,
    ) -> str:
        inst = self.conn.execute("SELECT * FROM installments WHERE id = ?", (installment_id,)).fetchone()
        if not inst:
            raise ValueError("Parcela não encontrada.")
        if inst["status"] == "paga" and not force_repay:
            raise PermissionError("Parcela já está paga. Confirme antes de registrar novamente.")
        if amount_paid <= 0:
            raise ValueError("Valor pago deve ser maior que zero.")

        new_paid = round(inst["paid_amount"] + amount_paid, 2)
        next_status = "paga" if new_paid >= inst["amount"] - 0.005 else "pendente"
        pay_date = paid_at or datetime.now(timezone.utc).isoformat()
        seq = self.conn.execute("SELECT COALESCE(MAX(id), 0) + 1 FROM payments_history").fetchone()[0]
        receipt = f"REC-{datetime.now().year}-{seq:05d}"

        with self.conn:
            self.conn.execute(
                "UPDATE installments SET paid_amount = ?, status = ?, paid_at = ?, payment_method = ? WHERE id = ?",
                (new_paid, next_status, pay_date, payment_method, installment_id),
            )
            self.conn.execute(
                """
                INSERT INTO payments_history (installment_id, contract_id, amount_paid, payment_method, paid_at, receipt_code)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (installment_id, inst["contract_id"], amount_paid, payment_method, pay_date, receipt),
            )
        self.log_audit("PAGAMENTO_PARCELA", f"Parcela #{inst['installment_number']} paga (R$ {amount_paid:.2f}) - {receipt}.")
        return receipt

    def _seed_if_empty(self) -> None:
        return None
