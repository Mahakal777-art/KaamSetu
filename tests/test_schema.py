import concurrent.futures
import pathlib
import sqlite3
import tempfile
import unittest
import uuid

ROOT = pathlib.Path(__file__).resolve().parents[1]
MIGRATION = (ROOT / "migrations" / "0001_payments.sql").read_text(encoding="utf-8")

def connect(path):
    db = sqlite3.connect(path, timeout=20)
    db.execute("PRAGMA busy_timeout=20000")
    db.execute("PRAGMA foreign_keys=ON")
    return db

def insert_order(db, order_id, user_id, product_id, amount, idempotency, status="CREATED"):
    return db.execute(
        """INSERT OR IGNORE INTO orders
        (id,user_id,product_id,amount_paise,unique_ref,provider,status,expires_at,idempotency_key,created_at,updated_at)
        VALUES(?,?,?,?,?,'manual_upi',?,?,?,1000,1000)""",
        (order_id,user_id,product_id,amount,"KS"+order_id[:8],status,9999999999,idempotency)
    )

class PaymentSchemaTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.executescript(MIGRATION)

    def tearDown(self):
        self.db.close()

    def test_200_concurrent_pending_orders_have_no_amount_collision_across_price_bands(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(pathlib.Path(directory) / "concurrent.sqlite")
            with connect(path) as db:
                db.executescript(MIGRATION)
            products = [
                ("premium-document-review", 9900),
                ("kendra-monthly", 49900),
                ("kendra-annual", 499000),
            ]
            def place(index):
                db = connect(path)
                product_id, base = products[index % 3]
                start = (index * 17 % 99) + 1
                try:
                    for offset in range(99):
                        suffix = ((start - 1 + offset) % 99) + 1
                        order_id = uuid.uuid4().hex
                        cur = insert_order(db, order_id, "user-"+str(index), product_id,
                                           base + suffix, "idem-key-"+str(index))
                        db.commit()
                        if cur.rowcount == 1:
                            return base + suffix
                    raise AssertionError("suffix pool exhausted unexpectedly")
                finally:
                    db.close()
            with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
                amounts = list(pool.map(place, range(200)))
            self.assertEqual(len(amounts), 200)
            self.assertEqual(len(set(amounts)), 200)
            with connect(path) as db:
                rows = db.execute("SELECT COUNT(*),COUNT(DISTINCT amount_paise) FROM orders WHERE status='CREATED'").fetchone()
                self.assertEqual(rows, (200, 200))

    def test_only_99_pending_amounts_allowed_for_one_base_price(self):
        product = "premium-document-review"
        for suffix in range(1, 100):
            order_id = uuid.uuid4().hex
            cur = insert_order(self.db, order_id, "u"+str(suffix), product, 9900+suffix, "key-"+str(suffix))
            self.assertEqual(cur.rowcount, 1)
        order_id = uuid.uuid4().hex
        cur = insert_order(self.db, order_id, "user-overflow", product, 9901, "overflow-key")
        self.assertEqual(cur.rowcount, 0)

    def test_same_utr_cannot_be_attached_to_two_orders(self):
        insert_order(self.db, "order-111", "u1", "premium-document-review", 9901, "idempotency-111")
        insert_order(self.db, "order-222", "u2", "premium-document-review", 9902, "idempotency-222")
        self.db.execute("INSERT INTO payments(id,order_id,utr) VALUES('p1','order-111','123456789012')")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO payments(id,order_id,utr) VALUES('p2','order-222','123456789012')")

    def test_idempotency_key_is_unique_per_user(self):
        insert_order(self.db, "order-111", "u1", "premium-document-review", 9901, "same-key-1234")
        cur = insert_order(self.db, "order-222", "u1", "premium-document-review", 9902, "same-key-1234")
        self.assertEqual(cur.rowcount, 0)

    def test_approval_entitlement_is_idempotent(self):
        insert_order(self.db, "order-111", "u1", "premium-document-review", 9901, "idempotency-111", "APPROVED")
        values = ("entitlement-1","u1","premium-document-review",1000,None,"order-111","ACTIVE",1000)
        self.db.execute("INSERT OR IGNORE INTO entitlements VALUES(?,?,?,?,?,?,?,?)", values)
        self.db.execute("INSERT OR IGNORE INTO entitlements VALUES(?,?,?,?,?,?,?,?)",
                        ("entitlement-2","u1","premium-document-review",1001,None,"order-111","ACTIVE",1001))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM entitlements WHERE order_id='order-111'").fetchone()[0], 1)

    def test_finalized_order_releases_its_amount_slot(self):
        insert_order(self.db, "order-111", "u1", "premium-document-review", 9901, "idempotency-111")
        self.db.execute("UPDATE orders SET status='APPROVED' WHERE id='order-111'")
        cur = insert_order(self.db, "order-222", "u2", "premium-document-review", 9901, "idempotency-222")
        self.assertEqual(cur.rowcount, 1)

    def test_integer_paise_and_foreign_keys(self):
        product = self.db.execute("SELECT price_paise FROM products WHERE id='premium-document-review'").fetchone()[0]
        self.assertEqual(product, 9900)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO orders(id,user_id,product_id,amount_paise,unique_ref,provider,status,expires_at,idempotency_key,created_at,updated_at)
                VALUES('bad','u','missing',9901,'BAD','manual_upi','CREATED',9999999999,'bad-idem',1,1)"""
            )

if __name__ == "__main__":
    unittest.main()
