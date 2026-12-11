
import sqlite3
from datetime import datetime, timezone

DATABASE_NAME = "voxguard.db"


def get_connection():
    return sqlite3.connect(DATABASE_NAME)


def initialize_database():
    connection = get_connection()
    cursor = connection.cursor()

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS service_orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            customer TEXT NOT NULL,
            country TEXT NOT NULL,
            number_quantity INTEGER NOT NULL,
            service_profile TEXT NOT NULL,
            status TEXT NOT NULL
        )
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS customers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            customer_name TEXT NOT NULL,
            country TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(customer_name, country)
        )
    """)

    cursor.execute("PRAGMA table_info(service_orders)")
    columns = [column[1] for column in cursor.fetchall()]

    if "customer_id" not in columns:
        cursor.execute(
            "ALTER TABLE service_orders ADD COLUMN customer_id INTEGER"
        )

    # Activity log table
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS activity_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_type TEXT NOT NULL,
            description TEXT NOT NULL,
            order_id INTEGER,
            customer TEXT,
            country TEXT,
            status TEXT,
            created_at TEXT NOT NULL
        )
    """)

    cursor.execute("""
        SELECT DISTINCT customer, country
        FROM service_orders
    """)
    existing_customers = cursor.fetchall()

    now = datetime.now(timezone.utc).isoformat()

    for customer_name, country in existing_customers:
        cursor.execute("""
            INSERT OR IGNORE INTO customers
            (customer_name, country, created_at, updated_at)
            VALUES (?, ?, ?, ?)
        """, (customer_name, country, now, now))

        cursor.execute("""
            SELECT id FROM customers
            WHERE customer_name = ? AND country = ?
        """, (customer_name, country))

        customer_row = cursor.fetchone()

        if customer_row:
            cursor.execute("""
                UPDATE service_orders
                SET customer_id = ?
                WHERE customer = ? AND country = ?
                  AND customer_id IS NULL
            """, (customer_row[0], customer_name, country))

    connection.commit()
    connection.close()


def log_activity(
    cursor,
    event_type,
    description,
    order_id=None,
    customer=None,
    country=None,
    status=None
):
    cursor.execute("""
        INSERT INTO activity_logs (
            event_type,
            description,
            order_id,
            customer,
            country,
            status,
            created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
    """, (
        event_type,
        description,
        order_id,
        customer,
        country,
        status,
        datetime.now(timezone.utc).isoformat()
    ))


def get_activity_logs(limit=100):
    connection = get_connection()
    connection.row_factory = sqlite3.Row
    cursor = connection.cursor()

    cursor.execute("""
        SELECT *
        FROM activity_logs
        ORDER BY id DESC
        LIMIT ?
    """, (limit,))

    activities = [dict(row) for row in cursor.fetchall()]
    connection.close()

    return activities


def get_or_create_customer(customer_name, country):
    connection = get_connection()
    cursor = connection.cursor()

    now = datetime.now(timezone.utc).isoformat()

    cursor.execute("""
        INSERT OR IGNORE INTO customers
        (customer_name, country, created_at, updated_at)
        VALUES (?, ?, ?, ?)
    """, (customer_name, country, now, now))

    cursor.execute("""
        SELECT id FROM customers
        WHERE customer_name = ? AND country = ?
    """, (customer_name, country))

    result = cursor.fetchone()

    if not result:
        connection.close()
        raise ValueError("Unable to create or retrieve customer.")

    customer_id = result[0]

    cursor.execute("""
        UPDATE customers SET updated_at = ?
        WHERE id = ?
    """, (now, customer_id))

    connection.commit()
    connection.close()

    return customer_id


def create_pending_order(order):
    customer_id = get_or_create_customer(
        order["customer"],
        order["country"]
    )

    connection = get_connection()
    cursor = connection.cursor()

    cursor.execute("""
        INSERT INTO service_orders (
            customer,
            country,
            number_quantity,
            service_profile,
            status,
            customer_id
        )
        VALUES (?, ?, ?, ?, ?, ?)
    """, (
        order["customer"],
        order["country"],
        order["number_quantity"],
        order["service_profile"],
        "PENDING",
        customer_id
    ))

    order_id = cursor.lastrowid

    log_activity(
        cursor,
        "ORDER_SUBMITTED",
        f"Order #{order_id} submitted for approval: "
        f"{order['number_quantity']} numbers, "
        f"{order['service_profile']} profile.",
        order_id,
        order["customer"],
        order["country"],
        "PENDING"
    )

    connection.commit()
    connection.close()

    return order_id


def save_order(order):
    """Keep the existing function available for compatibility."""
    customer_id = get_or_create_customer(
        order["customer"],
        order["country"]
    )

    connection = get_connection()
    cursor = connection.cursor()

    cursor.execute("""
        INSERT INTO service_orders (
            customer,
            country,
            number_quantity,
            service_profile,
            status,
            customer_id
        )
        VALUES (?, ?, ?, ?, ?, ?)
    """, (
        order["customer"],
        order["country"],
        order["number_quantity"],
        order["service_profile"],
        "APPROVED",
        customer_id
    ))

    order_id = cursor.lastrowid

    log_activity(
        cursor,
        "ORDER_SAVED",
        f"Order #{order_id} saved directly as approved.",
        order_id,
        order["customer"],
        order["country"],
        "APPROVED"
    )

    connection.commit()
    connection.close()

    return order_id


def update_order_status(order_id, new_status):
    if new_status not in ("APPROVED", "REJECTED"):
        raise ValueError("Invalid order status.")

    connection = get_connection()
    cursor = connection.cursor()

    cursor.execute("""
        UPDATE service_orders
        SET status = ?
        WHERE id = ? AND status = 'PENDING'
    """, (new_status, order_id))

    updated = cursor.rowcount

    if updated == 1:
        cursor.execute("""
            SELECT customer, country
            FROM service_orders
            WHERE id = ?
        """, (order_id,))

        order = cursor.fetchone()
        customer, country = order

        event_type = (
            "ORDER_APPROVED"
            if new_status == "APPROVED"
            else "ORDER_REJECTED"
        )

        description = (
            f"Order #{order_id} was {new_status.lower()}."
        )

        log_activity(
            cursor,
            event_type,
            description,
            order_id,
            customer,
            country,
            new_status
        )

    connection.commit()
    connection.close()

    return updated == 1


def get_order_by_id(order_id):
    connection = get_connection()
    connection.row_factory = sqlite3.Row
    cursor = connection.cursor()

    cursor.execute("""
        SELECT * FROM service_orders
        WHERE id = ?
    """, (order_id,))

    order = cursor.fetchone()
    connection.close()

    return dict(order) if order else None


def get_customer(customer_name, country):
    connection = get_connection()
    connection.row_factory = sqlite3.Row
    cursor = connection.cursor()

    cursor.execute("""
        SELECT * FROM customers
        WHERE customer_name = ? AND country = ?
    """, (customer_name, country))

    customer = cursor.fetchone()
    connection.close()

    return dict(customer) if customer else None


def get_customer_orders(customer_id):
    connection = get_connection()
    connection.row_factory = sqlite3.Row
    cursor = connection.cursor()

    cursor.execute("""
        SELECT * FROM service_orders
        WHERE customer_id = ?
        ORDER BY id DESC
    """, (customer_id,))

    orders = [dict(row) for row in cursor.fetchall()]
    connection.close()

    return orders
