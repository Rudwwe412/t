import os
import json
import hmac
import hashlib
import datetime as dt
import time
from decimal import Decimal, ROUND_HALF_UP
from dataclasses import dataclass
from functools import wraps

import bcrypt
import jwt
import pytz
import logging
from flask import Flask, jsonify, request, abort, g
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from flask_cors import CORS
from sqlalchemy import create_engine, func, text, select, Column, Integer, DateTime, ForeignKey, or_
from sqlalchemy.orm import sessionmaker, declarative_base
from sqlalchemy.ext.automap import automap_base
from dotenv import load_dotenv
from apscheduler.schedulers.background import BackgroundScheduler
import atexit

load_dotenv()
DB_URL = os.getenv("DATABASE_URL")
if not DB_URL:
    raise RuntimeError("DATABASE_URL env var is required")
engine = create_engine(
    DB_URL,
    pool_pre_ping=True,
    pool_recycle=3600,
    pool_size=20,           # Размер пула соединений
    max_overflow=30,        # Максимальное количество дополнительных соединений
    pool_timeout=30,        # Таймаут ожидания соединения
    echo=False              # Отключаем SQL логи для production
)
Session = sessionmaker(bind=engine)
Base = automap_base()
Base.prepare(autoload_with=engine)

# Московская временная зона
MSK_TZ = pytz.timezone('Europe/Moscow')

def now_msk():
    """Возвращает текущее время в московской временной зоне"""
    return dt.datetime.now(MSK_TZ)

def handle_api_error(e, operation="operation", log_level=logging.ERROR):
    """
    Безопасная обработка ошибок API
    Логирует детальную ошибку на сервере, возвращает общую ошибку клиенту
    """
    error_id = int(time.time() * 1000000) % 1000000  # Уникальный ID ошибки

    # Логируем детальную ошибку на сервере
    logging.log(log_level, f"API Error {error_id} in {operation}: {str(e)}", exc_info=True)

    # Возвращаем общую ошибку клиенту
    return jsonify({
        'error': 'Internal server error occurred',
        'error_id': error_id,
        'message': 'Please contact support if the problem persists'
    }), 500

# Функция автоотмены заказов
def auto_cancel_expired_orders():
    """Автоматически отменяет просроченные заказы"""
    try:
        session = Session()
        now = now_msk()

        # Ищем заказы со статусом CREATED (PENDING), созданные более 30 минут назад
        created_expiry_time = now - dt.timedelta(minutes=30)
        expired_created_orders = session.query(Order).filter(
            Order.status.in_(['PENDING', 'CREATED']),
            Order.created_at <= created_expiry_time
        ).all()

        # Ищем заказы со статусом AWAITING_PAYMENT, у которых истек срок оплаты
        expired_payment_orders = session.query(Order).filter(
            Order.status == 'AWAITING_PAYMENT',
            Order.expires_at <= now
        ).all()

        expired_orders = expired_created_orders + expired_payment_orders

        if not expired_orders:
            return

        order_logger.info(f"Found {len(expired_orders)} expired orders to auto-cancel ({len(expired_created_orders)} created orders, {len(expired_payment_orders)} payment orders)")

        cancelled_count = 0
        for order in expired_orders:
            try:
                # Изменяем статус заказа на AUTO_CANCELLED
                order.status = 'AUTO_CANCELLED'

                # Освобождаем зарезервированное количество товаров
                order_items = session.query(OrderItem).filter_by(order_id=order.id).all()
                for item in order_items:
                    if item.offer_id:
                        supplier_offer = session.query(SupplierOffer).filter_by(
                            id=item.offer_id
                        ).first()

                        if supplier_offer:
                            # Уменьшаем зарезервированное количество
                            supplier_offer.reserved_qty = max(0, supplier_offer.reserved_qty - item.qty)
                            order_logger.info(f"Released {item.qty} units for offer {supplier_offer.id}")

                reason = "created timeout" if order in expired_created_orders else "payment timeout"
                order_logger.info(f"Order {order.id} auto-cancelled due to {reason}")
                cancelled_count += 1

            except Exception as e:
                order_logger.error(f"Error auto-cancelling order {order.id}: {e}")
                session.rollback()
                continue

        if cancelled_count > 0:
            session.commit()
            order_logger.info(f"Successfully auto-cancelled {cancelled_count} orders")
        else:
            session.rollback()

    except Exception as e:
        order_logger.error(f"Error in auto_cancel_expired_orders: {e}")
        if session:
            session.rollback()
    finally:
        if session:
            session.close()

# Функция обновления комиссий пользователей за последние 30 дней
def update_user_commissions():
    """Обновляет комиссию пользователей на основе оплаченных заказов за последние 30 дней"""
    try:
        session = Session()
        now = now_msk()

        # Вычисляем дату 30 дней назад
        cutoff_date = now - dt.timedelta(days=30)

        # Получаем всех пользователей с прогрессом комиссии
        users_with_progress = session.query(UserCommissionProgress).all()

        updated_count = 0
        for user_progress in users_with_progress:
            try:
                user_id = user_progress.user_id

                # Подсчитываем количество оплаченных товаров за последние 30 дней
                paid_items_count = session.execute(
                    text("""
                        SELECT COALESCE(SUM(oi.qty), 0) as paid_items
                        FROM `order` o
                        JOIN order_item oi ON o.id = oi.order_id
                        WHERE o.buyer_user_id = :user_id
                        AND o.status = 'PAID'
                        AND o.created_at >= :cutoff_date
                    """),
                    {"user_id": user_id, "cutoff_date": cutoff_date}
                ).fetchone()

                new_total = int(paid_items_count[0]) if paid_items_count else 0

                # Обновляем только если значение изменилось
                if user_progress.total_items_ordered != new_total:
                    old_total = user_progress.total_items_ordered
                    user_progress.total_items_ordered = new_total
                    updated_count += 1

                    logging.info(f"Updated commission progress for user {user_id}: {old_total} -> {new_total} paid items (last 30 days)")

            except Exception as e:
                logging.error(f"Error updating commission for user {user_progress.user_id}: {e}")
                continue

        if updated_count > 0:
            session.commit()
            logging.info(f"Successfully updated commission progress for {updated_count} users")
        else:
            session.rollback()
            logging.info("No commission updates needed")

    except Exception as e:
        logging.error(f"Error in update_user_commissions: {e}")
        if session:
            session.rollback()
    finally:
        if session:
            session.close()

# --- AUTH utils ---
JWT_SECRET = os.getenv("JWT_SECRET", "dev")
ACCESS_TTL_MIN = int(os.getenv("ACCESS_TTL_MIN", "1440"))  # 24 hours for better UX
REFRESH_TTL_DAYS = int(os.getenv("REFRESH_TTL_DAYS", "30"))  # 30 days for persistent login
WEBHOOK_SECRET = os.getenv("PAYMENT_WEBHOOK_SECRET", "dev")

# Таблицы из автомапа (имена как в SQL)
try:
    User = Base.classes.user
    Category = Base.classes.category
    Subcategory = Base.classes.subcategory
    Product = Base.classes.product
    ProductVariant = Base.classes.product_variant
    Memory = Base.classes.memory
    Color = Base.classes.color
    SimType = Base.classes.sim_type
    Supplier = Base.classes.supplier
    SupplierOffer = Base.classes.supplier_offer
    CommissionPolicy = Base.classes.commission_policy
    ProductImage = Base.classes.product_image
    Role = Base.classes.role
    try:
        UserRole = Base.classes.user_role
    except AttributeError:
        print("[WARNING] user_role table not accessible via automap, defining manually")
        UserRole = None
    SubscriptionPlan = Base.classes.subscription_plan
    UserSubscription = Base.classes.user_subscription
    UserCommissionProgress = Base.classes.user_commission_progress
    Order = Base.classes.order
    OrderItem = Base.classes.order_item
    ProductDailyPrice = Base.classes.product_daily_price
    MarketBenchmarkPrice = Base.classes.market_benchmark_price
    Payment = Base.classes.payment
    try:
        Wishlist = Base.classes.wishlist
    except AttributeError:
        print("[WARNING] wishlist table not accessible via automap, defining manually")
        # Создаем отдельный declarative base для ручных моделей
        ManualBase = declarative_base()
        ManualBase.metadata.bind = engine

        class Wishlist(ManualBase):
            __tablename__ = 'wishlist'

            id = Column(Integer, primary_key=True, autoincrement=True)
            user_id = Column(Integer, nullable=False)
            variant_id = Column(Integer, nullable=False)
            created_at = Column(DateTime, default=func.current_timestamp())
    print(f"[OK] Successfully mapped {len([c for c in dir(Base.classes) if not c.startswith('_')])} tables")
except Exception as e:
    print(f"[ERROR] Failed to map tables: {e}")
    raise

# Настройка логирования
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s %(levelname)s %(name)s: %(message)s',
    handlers=[
        logging.FileHandler('marketplace.log'),
        logging.StreamHandler()
    ]
)

# Создаем логгеры для разных компонентов
auth_logger = logging.getLogger('auth')
order_logger = logging.getLogger('order')
cart_logger = logging.getLogger('cart')
security_logger = logging.getLogger('security')

app = Flask(__name__, static_folder='.', static_url_path='')
app.config['JSON_AS_ASCII'] = False  # Поддержка Unicode в JSON

# Улучшенная CORS политика
cors_origins = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://localhost:3001,http://localhost:5000,http://127.0.0.1:5000").split(",")
CORS(app, origins=cors_origins,
     methods=['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
     allow_headers=['Content-Type', 'Authorization'],
     supports_credentials=True)

# Rate limiter setup
limiter = Limiter(
    key_func=get_remote_address,
    app=app,
    default_limits=["200/hour"]
)

def hash_password(plain: str) -> str:
    return bcrypt.hashpw(plain.encode(), bcrypt.gensalt()).decode()

def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode(), hashed.encode())
    except Exception:
        return False

def _jwt_encode(payload, ttl_seconds):
    now = int(time.time())
    payload = {**payload, "iat": now, "exp": now + ttl_seconds}
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")

def make_access_token(user_id: int, roles: list[str]) -> str:
    return _jwt_encode({"sub": str(user_id), "typ": "access", "roles": roles},
                       ACCESS_TTL_MIN * 60)

def make_refresh_token(user_id: int) -> str:
    return _jwt_encode({"sub": str(user_id), "typ": "refresh"},
                       REFRESH_TTL_DAYS * 24 * 3600)

def get_min_price_for_product(session, product_id):
    """Получить минимальную цену для продукта из предложений поставщиков"""
    result = session.query(func.min(SupplierOffer.price_rub)).join(ProductVariant).filter(
        ProductVariant.product_id == product_id,
        SupplierOffer.is_active == True,
        SupplierOffer.is_hidden_by_admin == False,
        (SupplierOffer.stock_qty - SupplierOffer.reserved_qty) > 0
    ).scalar()
    return float(result) if result else None

def get_total_stock_for_product(session, product_id):
    """Получить общий остаток для продукта из предложений поставщиков"""
    result = session.query(func.sum(SupplierOffer.stock_qty - SupplierOffer.reserved_qty)).join(ProductVariant).filter(
        ProductVariant.product_id == product_id,
        SupplierOffer.is_active == True,
        SupplierOffer.is_hidden_by_admin == False,
        (SupplierOffer.stock_qty - SupplierOffer.reserved_qty) > 0
    ).scalar()
    return int(result) if result else None

def _jwt_decode(token):
    return jwt.decode(token, JWT_SECRET, algorithms=["HS256"])

def auth_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        hdr = request.headers.get("Authorization", "")
        if not hdr.startswith("Bearer "):
            abort(401, "missing bearer token")
        token = hdr.split(" ", 1)[1].strip()
        try:
            payload = _jwt_decode(token)
        except jwt.ExpiredSignatureError:
            abort(401, "token expired")
        except Exception:
            abort(401, "invalid token")
        request.user_id = int(payload.get("sub"))
        request.user_roles = set(payload.get("roles", []))
        return fn(*args, **kwargs)
    return wrapper

def roles_required(*need_roles):
    def deco(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            if not getattr(request, "user_roles", None):
                abort(401, "unauthorized")
            if not (set(need_roles) & set(request.user_roles)):
                abort(403, "forbidden")
            return fn(*args, **kwargs)
        return wrapper
    return deco

def get_user_roles(session, user_id: int) -> list[str]:
    if UserRole is None:
        # Use raw SQL if UserRole automap failed
        rows = session.execute(text("""
            SELECT r.code
            FROM role r
            JOIN user_role ur ON ur.role_id = r.id
            WHERE ur.user_id = :user_id
        """), {"user_id": user_id}).scalars().all()
        return list(rows)
    else:
        rows = (session.execute(
            select(Role.code).select_from(Role)
            .join(UserRole, UserRole.role_id == Role.id)
            .where(UserRole.user_id == user_id)
        ).scalars().all())
        return list(rows)

def verify_webhook_signature(raw_body: bytes, header_sig: str) -> bool:
    mac = hmac.new(WEBHOOK_SECRET.encode(), raw_body, hashlib.sha256).hexdigest()
    # сравнение в постоянном времени:
    return hmac.compare_digest(mac, (header_sig or "").lower())



def enqueue_outbox_event(session, topic, payload):
    session.execute(
        text("INSERT INTO outbox_event(topic, payload_json) VALUES (:topic, :payload)"),
        {"topic": topic, "payload": json.dumps(payload)},
    )


class MockPaymentProvider:
    def __init__(self, secret):
        self.secret = secret or ""

    def create_payment_session(self, payment_id):
        external_id = f"mock-{payment_id}"
        pay_url = f"https://pay.example.com/mock/{external_id}"
        return external_id, pay_url

    def verify_signature(self, raw_body, signature):
        if not signature or not self.secret:
            return False
        expected = hmac.new(self.secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, signature)


payment_provider = MockPaymentProvider(WEBHOOK_SECRET)



# --------- Утилиты ----------

def row2dict(row, fields):
    return {f: getattr(row, f) for f in fields}


def get_active_subscription_pct(session, user_id ):
    q = (
        session.query(SubscriptionPlan.commission_percent)
        .join(UserSubscription, UserSubscription.plan_id == SubscriptionPlan.id)
        .filter(
            UserSubscription.user_id == user_id,
            UserSubscription.status == "ACTIVE",
            UserSubscription.expires_at > func.now(),
        )
        .order_by(UserSubscription.expires_at.desc())
        .limit(1)
    )
    r = q.first()
    return float(r[0]) if r else None


@dataclass
class Policy:
    base: float
    step: float
    floor: float
    min_fee: float
    max_fee: float


def get_policy(session) -> Policy:
    pol = (
        session.query(CommissionPolicy)
        .order_by(CommissionPolicy.active_from.desc())
        .first()
    )
    if pol is None:
        raise RuntimeError("No commission policy found")
    return Policy(
        base=float(pol.base_percent),
        step=float(pol.per_item_decrement_pct),
        floor=float(pol.floor_percent),
        min_fee=float(pol.min_fee_rub),
        max_fee=float(pol.max_fee_rub),
    )


def calc_service_fee_for_order(
    items, policy: Policy, subscription_pct: float | None, lifetime_start_index: int
):
    """
    Возвращает:
      total_fee_int, per_line_fees_int(list), percent_start_per_line(list[float]), step_index_start_per_line(list[int]), lifetime_end_index

    Правила:
    - БЕЗ подписки:
        * лестница по ЕДИНИЦАМ заказа: base, base-step, ... до floor;
        * для каждой единицы: fee = price * pct/100, округлить до целого рубля (HALF_UP),
          затем применить min/max НА ЕДИНИЦУ;
        * order-level cap НЕ применяется.
    - С подпиской:
        * для каждой ЕДИНИЦЫ используется процент подписки;
        * НЕТ нижней границы, ТОЛЬКО верхняя (max_fee) на единицу;
        * лестница не применяется.
    """

    from decimal import Decimal, ROUND_HALF_UP

    def IR(v) -> Decimal:
        """Округление до целого рубля (HALF_UP), результат Decimal-интом."""
        return Decimal(str(v)).quantize(Decimal('1'), ROUND_HALF_UP)

    # Политика
    base  = Decimal(str(policy.base))       # 2.50
    step  = Decimal(str(policy.step))       # 0.50
    floor = Decimal(str(policy.floor))      # 0.50
    min_fee_unit = IR(policy.min_fee)       # 790 по умолчанию
    max_fee_unit = IR(policy.max_fee)       # 4000 по умолчанию

    per_line_fees = [Decimal('0')] * len(items)
    percent_start = [None] * len(items)      # стартовый процент для первой единицы строки
    step_index_start = [None] * len(items)   # «жизненный» индекс первой единицы строки
    unit_counter = int(lifetime_start_index) # сколько единиц уже было ДО этого заказа

    # ----- ВЕТКА С ПОДПИСКОЙ (процент на каждую единицу, без нижней границы) -----
    if subscription_pct is not None:
        pct = Decimal(str(subscription_pct))
        total = Decimal('0')
        for i, it in enumerate(items):
            price = Decimal(str(it["unit_price"]))
            qty   = int(it["qty"])
            step_index_start[i] = unit_counter + 1
            percent_start[i] = float(pct)

            line_sum = Decimal('0')
            for _ in range(qty):
                fee_unit = IR(price * pct / Decimal('100'))
                # только верхняя граница на единицу
                if fee_unit > max_fee_unit:
                    fee_unit = max_fee_unit
                line_sum += fee_unit
                unit_counter += 1

            per_line_fees[i] = line_sum
            total += line_sum

        return int(total), [int(x) for x in per_line_fees], percent_start, step_index_start, unit_counter

    # ----- ВЕТКА БЕЗ ПОДПИСКИ (лестница по единицам, min/max на ЕДИНИЦУ) -----
    total = Decimal('0')
    for i, it in enumerate(items):
        price = Decimal(str(it["unit_price"]))
        qty   = int(it["qty"])
        step_index_start[i] = unit_counter + 1

        line_sum = Decimal('0')
        for _ in range(qty):
            # эффективный процент для текущей «жизненной» единицы
            eff_pct = base - step * Decimal(unit_counter)
            if eff_pct < floor:
                eff_pct = floor

            if percent_start[i] is None:
                percent_start[i] = float(eff_pct)

            fee_unit = IR(price * eff_pct / Decimal('100'))
            # min/max НА ЕДИНИЦУ
            if fee_unit < min_fee_unit:
                fee_unit = min_fee_unit
            if fee_unit > max_fee_unit:
                fee_unit = max_fee_unit

            line_sum += fee_unit
            unit_counter += 1

        per_line_fees[i] = line_sum
        total += line_sum

    return int(total), [int(x) for x in per_line_fees], percent_start, step_index_start, unit_counter


# --------- Эндпоинты аутентификации ----------
@app.post("/auth/login")
@limiter.limit("5/minute")  # анти-брутфорс
def auth_login():
    s = Session()
    try:
        data = request.get_json(force=True)
        email = (data.get("email") or "").strip().lower()
        password = data.get("password") or ""
        u = s.query(User).filter(User.email == email, User.is_blocked == False).first()
        if not u or not u.password_hash or not verify_password(password, u.password_hash):
            auth_logger.warning(f"Failed login attempt for email: {email} from IP: {request.remote_addr}")
            abort(401, "invalid credentials")
        roles = get_user_roles(s, u.id)
        auth_logger.info(f"Successful login for user_id={u.id}, email={email} from IP: {request.remote_addr}")
        return jsonify({
            "access": make_access_token(u.id, roles),
            "refresh": make_refresh_token(u.id),
            "user": {"id": u.id, "email": u.email, "roles": roles}
        })
    finally:
        s.close()

@app.post("/auth/refresh")
def auth_refresh():
    data = request.get_json(force=True)
    token = data.get("refresh")
    try:
        pl = _jwt_decode(token)
        if pl.get("typ") != "refresh":
            abort(401, "not refresh")
    except jwt.ExpiredSignatureError:
        abort(401, "refresh expired")
    except Exception:
        abort(401, "invalid refresh")
    uid = int(pl["sub"])
    s = Session()
    try:
        # актуальные роли на момент рефреша
        roles = get_user_roles(s, uid)
        return jsonify({"access": make_access_token(uid, roles)})
    finally:
        s.close()

@app.get("/auth/me")
@auth_required
def auth_me():
    s = Session()
    try:
        u = s.get(User, request.user_id)
        return jsonify({
            "id": u.id, "email": u.email, "display_name": u.display_name,
            "roles": list(request.user_roles)
        })
    finally:
        s.close()


# --------- Эндпоинты каталога ----------


@app.get("/api/v1/products/<handle>")
def product_details(handle):
    session = Session()
    try:
        product = (
            session.query(Product)
            .filter(Product.handle == handle, Product.is_active.is_(True))
            .first()
        )
        if not product:
            abort(404, "product not found")
        variants = (
            session.query(ProductVariant)
            .filter(ProductVariant.product_id == product.id, ProductVariant.is_active.is_(True))
            .all()
        )
        variant_ids = tuple([variant.id for variant in variants] or [0])
        best_prices = dict(
            session.execute(
                text(
                    """
                SELECT variant_id, MIN(price_rub) AS best_price
                FROM supplier_offer
                WHERE is_active=1 AND is_hidden_by_admin=0 AND (stock_qty - reserved_qty) > 0
                      AND variant_id IN :ids
                GROUP BY variant_id
            """
                ),
                {"ids": variant_ids},
            ).fetchall()
        )
        data_variants = []
        for variant in variants:
            data_variants.append(
                {
                    "id": variant.id,
                    "memory_id": variant.memory_id,
                    "color_id": variant.color_id,
                    "sku": variant.sku,
                    "best_price_rub": int(best_prices.get(variant.id))
                    if variant.id in best_prices
                    else None,
                }
            )
        data = {
            "id": product.id,
            "name": product.name,
            "handle": product.handle,
            "brand": product.brand,
            "description": product.description,
            "variants": data_variants,
        }
        return jsonify(data)
    finally:
        session.close()


@app.get("/api/v1/products/<handle>/price-trend")
def product_price_trend(handle):
    days = request.args.get("days", 30, type=int)
    session = Session()
    try:
        product = session.query(Product).filter(Product.handle == handle).first()
        if not product:
            abort(404, "product not found")
        since = (dt.date.today() - dt.timedelta(days=days - 1)).isoformat()
        rows = (
            session.query(ProductDailyPrice)
            .filter(
                ProductDailyPrice.product_id == product.id,
                ProductDailyPrice.price_date >= since,
            )
            .order_by(ProductDailyPrice.price_date.asc())
            .all()
        )
        return jsonify(
            {
                "product_id": product.id,
                "handle": product.handle,
                "series": [
                    {"date": row.price_date.isoformat(), "price_rub": int(row.price_rub)}
                    for row in rows
                ],
            }
        )
    finally:
        session.close()



@app.post("/api/v1/orders")
@auth_required
@limiter.limit("10/minute")  # Защита от DoS атак
def create_order():
    payload = request.get_json(force=True)
    items = payload.get("items", [])
    if not items:
        order_logger.warning(f"Order creation failed: items required (user_id={request.user_id})")
        abort(400, "items required")

    # Базовая валидация перед обработкой
    for item in items:
        if not isinstance(item, dict):
            order_logger.warning(f"Order validation failed: invalid item format (user_id={request.user_id})")
            abort(400, "each item must be object")

        if "variant_id" not in item:
            order_logger.warning(f"Order validation failed: missing variant_id (user_id={request.user_id})")
            abort(400, "variant_id required")

        try:
            variant_id = int(item["variant_id"])
            if variant_id <= 0:
                order_logger.warning(f"Order validation failed: invalid variant_id {variant_id} (user_id={request.user_id})")
                abort(400, "variant_id must be positive")
        except (ValueError, TypeError):
            order_logger.warning(f"Order validation failed: non-integer variant_id {item['variant_id']} (user_id={request.user_id})")
            abort(400, "variant_id must be valid integer")

    # Проверка на дубликаты variant_id в заказе
    variant_ids = [int(item["variant_id"]) for item in items]
    if len(variant_ids) != len(set(variant_ids)):
        abort(400, "Duplicate variant_id in order")

    buyer_id = request.user_id
    requested_buyer = payload.get("buyer_user_id")
    if requested_buyer and int(requested_buyer) != buyer_id:
        abort(403, "buyer mismatch")

    # Идемпотентность через idempotency_key
    idempotency_key = payload.get("idempotency_key")
    if idempotency_key:
        # Проверим существующий заказ по этому ключу
        session = Session()
        try:
            existing_order = session.query(Order).filter(
                Order.buyer_user_id == buyer_id,
                Order.idempotency_key == idempotency_key
            ).first()
            if existing_order:
                return jsonify({
                    "id": existing_order.id,
                    "status": existing_order.status,
                    "service_fee_total_rub": float(existing_order.service_fee_total_rub),
                    "created_at": existing_order.created_at.isoformat()
                })
        finally:
            session.close()

    session = Session()
    try:
        policy = get_policy(session)
        sub_pct = get_active_subscription_pct(session, buyer_id)
        prog = session.get(UserCommissionProgress, buyer_id)
        lifetime = int(prog.total_items_ordered) if prog else 0

        # Дополнительная валидация qty (variant_id уже проверен выше)
        for item in items:
            qty_raw = item.get("qty", 1)
            try:
                qty = int(qty_raw)
                if qty <= 0:
                    order_logger.warning(f"Order validation failed: invalid qty {qty} (user_id={buyer_id})")
                    abort(400, "qty must be positive")
                if qty > 100:  # Разумное ограничение
                    order_logger.warning(f"Order validation failed: qty too large {qty} (user_id={buyer_id})")
                    abort(400, "qty too large (max 100)")
            except (ValueError, TypeError):
                order_logger.warning(f"Order validation failed: non-integer qty {qty_raw} (user_id={buyer_id})")
                abort(400, "qty must be valid integer")

        order_lines = []
        for payload_item in items:
            variant_id = int(payload_item["variant_id"])
            qty = int(payload_item.get("qty", 1))

            # Поиск всех доступных офферов для вариант, отсортированных по цене
            offers = (
                session.query(SupplierOffer)
                .filter(
                    SupplierOffer.variant_id == variant_id,
                    SupplierOffer.is_active.is_(True),
                    SupplierOffer.is_hidden_by_admin.is_(False),
                    (SupplierOffer.stock_qty - SupplierOffer.reserved_qty) > 0,
                )
                .order_by(SupplierOffer.price_rub.asc(), SupplierOffer.id.asc())
                .all()
            )

            # Блокируем офферы в порядке ID для предотвращения дедлоков
            if offers:
                offer_ids = [offer.id for offer in offers]
                locked_offers = (
                    session.query(SupplierOffer)
                    .filter(SupplierOffer.id.in_(offer_ids))
                    .order_by(SupplierOffer.id.asc())
                    .with_for_update()
                    .all()
                )
                # Пересортируем по цене после блокировки
                offers = sorted(locked_offers, key=lambda x: (x.price_rub, x.id))

            if not offers:
                abort(409, f"no available offer for variant {variant_id}")

            # Пытаемся зарезервировать товар атомарно с поддержкой сплиттинга
            remaining_qty = qty
            variant_order_lines = []

            for offer in offers:
                if remaining_qty <= 0:
                    break

                if remaining_qty < offer.min_order_qty:
                    continue

                # Проверяем сколько доступно у этого оффера
                available_qty = offer.stock_qty - offer.reserved_qty

                # Берём минимум из запрошенного и доступного
                qty_to_reserve = min(remaining_qty, available_qty)

                if qty_to_reserve < offer.min_order_qty:
                    continue

                # Проверка доступности БЕЗ резервирования (резерв делает триггер)
                result = session.execute(
                    text("""
                        SELECT id FROM supplier_offer
                        WHERE id = :offer_id AND (stock_qty - reserved_qty) >= :qty
                        FOR UPDATE
                    """),
                    {"offer_id": offer.id, "qty": qty_to_reserve}
                )

                if result.rowcount > 0:
                    # Успешно зарезервировано
                    variant_order_lines.append({
                        "variant_id": variant_id,
                        "supplier_id": offer.supplier_id,
                        "offer_id": offer.id,
                        "unit_price": float(offer.price_rub),
                        "qty": qty_to_reserve,
                    })
                    remaining_qty -= qty_to_reserve

            if remaining_qty > 0:
                order_logger.warning(f"Insufficient stock for variant {variant_id}: requested {qty}, available {qty - remaining_qty} (user_id={buyer_id})")
                abort(409, f"insufficient stock for variant {variant_id}, requested {qty}, available {qty - remaining_qty}")

            # Добавляем все сплит-линии для этого варианта
            order_lines.extend(variant_order_lines)

        total_fee, per_line_fees, percent_start, step_start, lifetime_end = calc_service_fee_for_order(
            [
                {"unit_price": line["unit_price"], "qty": line["qty"]}
                for line in order_lines
            ],
            policy,
            sub_pct,
            lifetime,
        )

        order = Order(
            buyer_user_id=buyer_id,
            status="CREATED",
            total_supplier_price_rub=sum(
                line["unit_price"] * line["qty"] for line in order_lines
            ),
            service_fee_total_rub=total_fee,
            used_subscription=(sub_pct is not None),
            idempotency_key=payload.get("idempotency_key"),
        )
        session.add(order)
        session.flush()

        for idx, line in enumerate(order_lines):
            order_item = OrderItem(
                order_id=order.id,
                supplier_id=line["supplier_id"],
                variant_id=line["variant_id"],
                offer_id=line["offer_id"],
                qty=line["qty"],
                unit_price_rub=line["unit_price"],
                commission_percent_start=Decimal(percent_start[idx]),
                service_fee_rub=Decimal(per_line_fees[idx]),
                step_index_start=step_start[idx],
            )
            session.add(order_item)
            # Резервирование НЕ делается при создании заказа - только после подтверждения

        # НЕ УВЕЛИЧИВАЕМ счетчик при создании заказа, только при оплате
        # units = sum(line["qty"] for line in order_lines)
        # if prog:
        #     prog.total_items_ordered = lifetime + units
        # else:
        #     session.execute(
        #         text(
        #             """
        #         INSERT INTO user_commission_progress (user_id, total_items_ordered)
        #         VALUES (:uid, :cnt)
        #         ON DUPLICATE KEY UPDATE total_items_ordered = total_items_ordered + :cnt
        #     """
        #         ),
        #         {"uid": buyer_id, "cnt": units},
        #     )

        enqueue_outbox_event(
            session,
            "ORDER_STATUS_CHANGED",
            {"order_id": int(order.id), "status": order.status},
        )

        session.commit()
        order_logger.info(f"Order created successfully: order_id={order.id}, buyer_id={buyer_id}, total={float(order.total_supplier_price_rub)}, items={len(order_lines)}")
        return (
            jsonify(
                {
                    "order_id": order.id,
                    "status": order.status,
                    "total_supplier_price_rub": float(order.total_supplier_price_rub),
                    "service_fee_total_rub": float(order.service_fee_total_rub),
                    "used_subscription": order.used_subscription,
                }
            ),
            201,
        )
    except Exception as e:
        session.rollback()
        order_logger.error(f"Order creation failed: {str(e)} (user_id={buyer_id})", exc_info=True)
        raise
    finally:
        session.close()


@app.post("/api/v1/payments/service-fee/init")
@auth_required
def init_service_fee():
    data = request.get_json(force=True)
    order_id = int(data.get("order_id", 0))
    if not order_id:
        abort(400, "order_id required")

    session = Session()
    try:
        order = session.get(Order, order_id)
        if not order:
            abort(404, "order not found")
        if order.buyer_user_id != request.user_id and not ({"ADMIN","MANAGER","OPERATOR"} & request.user_roles):
            abort(403, "forbidden")
        if order.status not in ("CREATED", "CONFIRMED", "AWAITING_PAYMENT"):
            abort(409, "bad order state")

        payment = (
            session.query(Payment)
            .filter(Payment.order_id == order.id, Payment.status == "PENDING")
            .order_by(Payment.created_at.desc())
            .first()
        )
        if not payment:
            payment = Payment(
                user_id=order.buyer_user_id,
                order_id=order.id,
                type="SERVICE_FEE",
                amount_rub=order.service_fee_total_rub,
                method="CARD",
                status="PENDING",
                external_id=None,
            )
            session.add(payment)
            session.flush()

        external_id, pay_url = payment_provider.create_payment_session(payment.id)
        payment.external_id = external_id
        if order.status != "AWAITING_PAYMENT":
            order.status = "AWAITING_PAYMENT"
            # Устанавливаем время истечения заказа через 30 минут
            order.expires_at = now_msk() + dt.timedelta(minutes=30)
            order_logger.info(f"Order {order.id} moved to AWAITING_PAYMENT - expires at {order.expires_at}")
            enqueue_outbox_event(
                session,
                "ORDER_STATUS_CHANGED",
                {"order_id": int(order.id), "status": order.status},
            )

        session.commit()
        return jsonify({"payment_id": payment.id, "pay_url": pay_url, "external_id": external_id})
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


@app.post("/api/v1/payments/webhook")
def payments_webhook():
    raw = request.get_data()  # байты
    header_sig = request.headers.get("X-Signature","")
    if not verify_webhook_signature(raw, header_sig):
        abort(401, "bad signature")

    payload = json.loads(raw.decode("utf-8"))
    # далее — твоя логика PAID/FAILED как уже было

    external_id = payload.get("external_id")
    payment_id = payload.get("payment_id")
    status = payload.get("status")
    if not status:
        abort(400, "status required")
    status = str(status).upper()

    session = Session()
    try:
        payment = None
        if external_id:
            payment = (
                session.query(Payment)
                .filter(Payment.external_id == external_id)
                .first()
            )
        if not payment and payment_id:
            payment = session.get(Payment, int(payment_id))
        if not payment:
            abort(404, "payment not found")
        if external_id and not payment.external_id:
            payment.external_id = external_id

        if payment.status == "PAID":
            return jsonify({"ok": True})

        if status == "PAID":
            payment.status = "PAID"
            payment.paid_at = func.now()
            order = session.get(Order, payment.order_id) if payment.order_id else None
            if order and order.status in ("CREATED", "CONFIRMED", "AWAITING_PAYMENT"):
                order.status = "PAID"
                session.execute(
                    text(
                        """
                  UPDATE order_item SET contact_revealed_at = NOW()
                  WHERE order_id = :oid
                """
                    ),
                    {"oid": order.id},
                )

                # ТОЛЬКО при оплате увеличиваем счетчик для расчета следующих комиссий
                order_items = session.query(OrderItem).filter_by(order_id=order.id).all()
                units = sum(item.qty for item in order_items)

                buyer_id = order.buyer_user_id
                prog = session.get(UserCommissionProgress, buyer_id)
                if prog:
                    prog.total_items_ordered = (prog.total_items_ordered or 0) + units
                else:
                    session.execute(
                        text(
                            """
                        INSERT INTO user_commission_progress (user_id, total_items_ordered)
                        VALUES (:uid, :cnt)
                        ON DUPLICATE KEY UPDATE total_items_ordered = total_items_ordered + :cnt
                    """
                        ),
                        {"uid": buyer_id, "cnt": units},
                    )

                order_logger.info(f"Updated commission progress for user {buyer_id}: +{units} items")

                # Снимаем резерв товаров и уменьшаем stock_qty при оплате
                session.execute(
                    text("""
                        INSERT INTO stock_movement(offer_id, kind, qty, order_id, note)
                        SELECT oi.offer_id, 'COMMIT', oi.qty, oi.order_id, 'commit on payment'
                        FROM order_item oi
                        WHERE oi.order_id = :oid AND oi.offer_id IS NOT NULL
                    """),
                    {"oid": order.id}
                )

                order_logger.info(f"Released reserves and committed stock for order {order.id}")

                enqueue_outbox_event(
                    session,
                    "ORDER_STATUS_CHANGED",
                    {"order_id": int(order.id), "status": order.status},
                )
            enqueue_outbox_event(
                session,
                "PAYMENT_PAID",
                {"payment_id": int(payment.id), "order_id": int(payment.order_id) if payment.order_id else None},
            )
        else:
            payment.status = status

        session.commit()
        return jsonify({"ok": True})
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


@app.post("/api/v1/orders/<int:order_id>/cancel")
@auth_required
def cancel_order(order_id):
    session = Session()
    try:
        order = session.get(Order, order_id)
        if not order:
            abort(404)
        if order.buyer_user_id != request.user_id and not ({"ADMIN","MANAGER","OPERATOR"} & request.user_roles):
            abort(403, "forbidden")
        if order.status not in ("CREATED", "CONFIRMED", "AWAITING_PAYMENT"):
            abort(409, "cannot cancel in this status")
        session.execute(
            text(
                """
          INSERT INTO stock_movement(offer_id, kind, qty, order_id, note)
          SELECT oi.offer_id, 'UNRESERVE', oi.qty, oi.order_id, 'user-cancel'
          FROM order_item oi
          LEFT JOIN stock_movement sm
            ON sm.order_id=oi.order_id AND sm.offer_id=oi.offer_id AND sm.kind='UNRESERVE'
          WHERE oi.order_id=:oid AND oi.offer_id IS NOT NULL AND sm.id IS NULL
        """
            ),
            {"oid": order.id},
        )
        order.status = "CANCELLED"
        enqueue_outbox_event(
            session,
            "ORDER_STATUS_CHANGED",
            {"order_id": int(order.id), "status": order.status},
        )
        session.commit()
        return jsonify({"ok": True})
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


@app.post("/api/v1/orders/<int:order_id>/confirm")
@auth_required
@roles_required("OPERATOR","MANAGER","ADMIN")
def confirm_order(order_id):
    """Подтвердить заказ - резервирует товары"""
    session = Session()
    try:
        order = session.get(Order, order_id)
        if not order:
            abort(404, "order not found")
        if order.status != "CREATED":
            abort(409, "order must be in CREATED status")

        # Резервируем товары
        order_items = session.query(OrderItem).filter_by(order_id=order.id).all()

        for item in order_items:
            # Проверяем доступность товара
            offer = session.get(SupplierOffer, item.offer_id)
            if not offer:
                abort(409, f"Offer {item.offer_id} not found")

            available_qty = offer.stock_qty - offer.reserved_qty
            if available_qty < item.qty:
                abort(409, f"Insufficient stock for offer {item.offer_id}: requested {item.qty}, available {available_qty}")

            # Резервируем товар
            session.execute(
                text("""
                    INSERT INTO stock_movement(offer_id, kind, qty, order_id, note)
                    VALUES (:offer_id, 'RESERVE', :qty, :order_id, 'reserve on confirm_order')
                """),
                {
                    "offer_id": item.offer_id,
                    "qty": item.qty,
                    "order_id": order.id,
                }
            )

        # Меняем статус заказа
        order.status = "CONFIRMED"
        enqueue_outbox_event(
            session,
            "ORDER_STATUS_CHANGED",
            {"order_id": int(order.id), "status": order.status},
        )
        session.commit()
        return jsonify({"ok": True, "status": "CONFIRMED"})

    except Exception as e:
        session.rollback()
        raise e
    finally:
        session.close()


@app.post("/api/v1/orders/<int:order_id>/fulfill")
@auth_required
@roles_required("OPERATOR","MANAGER","ADMIN")
def fulfill_order(order_id):
    session = Session()
    try:
        order = session.get(Order, order_id)
        if not order:
            abort(404)
        if order.status != "PAID":
            abort(409, "must be PAID")
        session.execute(
            text(
                """
          INSERT INTO stock_movement(offer_id, kind, qty, order_id, note)
          SELECT oi.offer_id, 'COMMIT', oi.qty, oi.order_id, 'fulfill'
          FROM order_item oi
          WHERE oi.order_id=:oid AND oi.offer_id IS NOT NULL
        """
            ),
            {"oid": order.id},
        )
        order.status = "FULFILLED"
        enqueue_outbox_event(
            session,
            "ORDER_STATUS_CHANGED",
            {"order_id": int(order.id), "status": order.status},
        )
        session.commit()
        return jsonify({"ok": True})
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


@app.post("/api/v1/admin/suppliers/<int:supplier_id>/approve")
@auth_required
@roles_required("ADMIN","MANAGER")
def admin_approve_supplier(supplier_id):
    s = Session()
    try:
        sup = s.get(Supplier, supplier_id)
        if not sup: abort(404)
        sup.is_approved = True
        sup.approved_by_user_id = request.user_id
        sup.approved_at = func.now()
        s.commit()
        return jsonify({"ok": True})
    except:
        s.rollback(); raise
    finally:
        s.close()


@app.patch("/api/v1/admin/offers/<int:offer_id>")
@auth_required
@roles_required("ADMIN","MANAGER")
def admin_update_offer(offer_id):
    s = Session()
    try:
        data = request.get_json(force=True)
        o = s.get(SupplierOffer, offer_id)
        if not o: abort(404)
        for field in ("price_rub","stock_qty","reserved_qty","min_order_qty",
                      "lead_time_days","is_active","is_hidden_by_admin"):
            if field in data and data[field] is not None:
                setattr(o, field, data[field])
        s.commit()
        return jsonify({"ok": True})
    except:
        s.rollback(); raise
    finally:
        s.close()


@app.patch("/api/v1/order-items/<int:item_id>/review")
@auth_required
def leave_review(item_id):
    s = Session()
    try:
        data = request.get_json(force=True)
        rating = data.get("rating")
        comment = (data.get("comment") or "").strip()
        oi = s.get(OrderItem, item_id)
        if not oi: abort(404)
        o = s.get(Order, oi.order_id)
        if o.buyer_user_id != request.user_id:
            abort(403, "not your order")
        if o.status not in ("PAID","FULFILLED"):
            abort(409, "order not paid/fulfilled")
        if rating is not None and not (1 <= int(rating) <= 5):
            abort(400, "rating must be 1..5")
        if rating is not None:
            oi.supplier_rating = int(rating)
        if comment:
            oi.supplier_comment = comment
        s.commit()
        return jsonify({"ok": True})
    except:
        s.rollback(); raise
    finally:
        s.close()

@app.get("/api/v1/orders/my")
@auth_required
def my_orders():
    s = Session()
    try:
        rows = (s.query(Order).filter(Order.buyer_user_id == request.user_id)
                .order_by(Order.created_at.desc()).limit(100).all())
        out = []
        for o in rows:
            items = s.query(OrderItem).filter(OrderItem.order_id == o.id).all()

            # Получаем подробную информацию о товарах
            detailed_items = []
            for i in items:
                # Получаем информацию о варианте товара
                variant_info = s.query(ProductVariant, Product).join(Product).filter(
                    ProductVariant.id == i.variant_id
                ).first()

                # Получаем информацию о поставщике
                supplier_info = s.query(Supplier).filter(Supplier.id == i.supplier_id).first()

                if variant_info:
                    variant, product = variant_info

                    # Формируем название товара с характеристиками
                    product_name = product.name
                    characteristics = []
                    if variant.memory and hasattr(variant.memory, 'label'):
                        characteristics.append(variant.memory.label)
                    if variant.color and hasattr(variant.color, 'label'):
                        characteristics.append(variant.color.label)
                    if variant.sim_type and hasattr(variant.sim_type, 'label'):
                        characteristics.append(variant.sim_type.label)

                    if characteristics:
                        product_name += f" ({', '.join(characteristics)})"

                    # Используем реальную комиссию из БД
                    item_commission = float(i.service_fee_rub) if i.service_fee_rub else 0.0

                    detailed_items.append({
                        "id": i.id,
                        "variant_id": i.variant_id,
                        "supplier_id": i.supplier_id,
                        "qty": i.qty,
                        "unit_price_rub": float(i.unit_price_rub),
                        "total_price_rub": float(i.unit_price_rub) * float(i.qty),
                        "commission_rub": item_commission,
                        "commission_percent": float(i.commission_percent_start) if i.commission_percent_start else 0.0,
                        "commission_step": i.step_index_start if i.step_index_start else 0,
                        "supplier_rating": i.supplier_rating,
                        "product_name": product_name,
                        "product_brand": product.brand or "Unknown",
                        "product_sku": variant.sku,
                        "supplier_name": supplier_info.name if supplier_info else "Unknown Supplier",
                        "supplier_contact": supplier_info.contact if supplier_info else None
                    })

            out.append({
                "id": o.id, "status": o.status,
                "total_supplier_price_rub": float(o.total_supplier_price_rub),
                "service_fee_total_rub": float(o.service_fee_total_rub),
                "created_at": o.created_at.isoformat(),
                "items": detailed_items
            })
        return jsonify(out)
    finally:
        s.close()

@app.get("/api/v1/admin/suppliers")
@auth_required
@roles_required("ADMIN","MANAGER","OPERATOR")
def admin_list_suppliers():
    s = Session()
    try:
        status = (request.args.get("status") or "pending").lower()
        q = s.query(Supplier)
        if status == "pending":
            q = q.filter(Supplier.is_approved == False, Supplier.is_active == True)
        elif status == "approved":
            q = q.filter(Supplier.is_approved == True)
        items = [{"id": x.id, "name": x.name, "contact": x.contact,
                  "is_approved": bool(x.is_approved)} for x in q.order_by(Supplier.id.desc()).limit(200)]
        return jsonify({"items": items})
    finally:
        s.close()

@app.get("/api/v1/admin/orders")
@auth_required
@roles_required("ADMIN","MANAGER","OPERATOR")
def admin_list_orders():
    s = Session()
    try:
        status = request.args.get("status")
        q = s.query(Order)
        if status:
            q = q.filter(Order.status == status)
        rows = (q.order_by(Order.created_at.desc()).limit(200).all())
        return jsonify([{"id": r.id, "status": r.status,
                         "buyer_user_id": r.buyer_user_id,
                         "service_fee_total_rub": float(r.service_fee_total_rub),
                         "created_at": r.created_at.isoformat()} for r in rows])
    finally:
        s.close()


# === API ROUTES ===

@app.route('/api/v1/catalog/categories', methods=['GET'])
def get_categories():
    """Получить список категорий с подкатегориями"""
    s = Session()
    try:
        categories_query = text("""
            SELECT
                c.id,
                c.name,
                c.handle,
                c.image_url,
                GROUP_CONCAT(
                    CONCAT(sc.id, ':', sc.name, ':', sc.handle)
                    SEPARATOR '|'
                ) as subcategories
            FROM category c
            LEFT JOIN subcategory sc ON c.id = sc.category_id
            GROUP BY c.id, c.name, c.handle, c.image_url
            ORDER BY c.name
        """)

        categories_data = s.execute(categories_query).fetchall()

        categories = []
        for row in categories_data:
            category = {
                'id': row.id,
                'name': row.name,
                'handle': row.handle,
                'image_url': row.image_url,
                'subcategories': []
            }

            if row.subcategories:
                subcats = row.subcategories.split('|')
                for subcat in subcats:
                    if subcat:
                        sub_id, sub_name, sub_handle = subcat.split(':')
                        category['subcategories'].append({
                            'id': int(sub_id),
                            'name': sub_name,
                            'handle': sub_handle
                        })

            categories.append(category)

        return jsonify({'categories': categories})
    except Exception as e:
        return handle_api_error(e, "get_categories")
    finally:
        s.close()


@app.route('/api/v1/catalog/categories/<int:category_id>/subcategories', methods=['GET'])
def get_subcategories(category_id):
    """Получить подкатегории для категории"""
    s = Session()
    try:
        subcategories = s.query(Subcategory).filter(
            Subcategory.category_id == category_id
        ).all()
        return jsonify([{
            'id': sub.id,
            'name': sub.name,
            'handle': sub.handle,
            'category_id': sub.category_id
        } for sub in subcategories])
    except Exception as e:
        return handle_api_error(e, "get_subcategories")
    finally:
        s.close()


@app.route('/api/v1/catalog/popular-subcategories', methods=['GET'])
def get_popular_subcategories():
    """Получить топ-8 популярных подкатегорий по количеству товаров"""
    s = Session()
    try:
        popular_subcategories_query = text("""
            SELECT
                sc.id,
                sc.name,
                sc.handle,
                c.name as category_name,
                c.handle as category_handle,
                COUNT(p.id) as product_count
            FROM subcategory sc
            LEFT JOIN category c ON sc.category_id = c.id
            LEFT JOIN product p ON sc.id = p.subcategory_id
            GROUP BY sc.id, sc.name, sc.handle, c.name, c.handle
            HAVING product_count > 0
            ORDER BY product_count DESC
            LIMIT 8
        """)

        subcategories_data = s.execute(popular_subcategories_query).fetchall()

        subcategories = []
        for row in subcategories_data:
            subcategory = {
                'id': row.id,
                'name': row.name,
                'handle': row.handle,
                'category_name': row.category_name,
                'category_handle': row.category_handle,
                'product_count': row.product_count
            }
            subcategories.append(subcategory)

        return jsonify({'popular_subcategories': subcategories})
    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()


@app.route('/api/v1/catalog/variants', methods=['GET'])
def get_product_variants():
    """Получить список вариантов товаров с ценами поставщиков"""
    s = Session()
    try:
        # Поиск
        search = request.args.get('search')

        # Базовый запрос - получаем варианты с минимальными ценами
        base_query = text("""
            SELECT DISTINCT
                pv.id as variant_id,
                pv.product_id,
                pv.sku,
                p.name as product_name,
                p.brand,
                p.handle as product_handle,
                p.description,
                p.subcategory_id,
                m.label as memory,
                c.label as color,
                st.label as sim_type,
                MIN(so.price_rub) as min_price,
                SUM(so.stock_qty - so.reserved_qty) as total_stock,
                pi.url as image_url,
                mbp.avg_market_price_rub as market_price_rub
            FROM product_variant pv
            JOIN product p ON pv.product_id = p.id
            LEFT JOIN memory m ON pv.memory_id = m.id
            LEFT JOIN color c ON pv.color_id = c.id
            LEFT JOIN sim_type st ON pv.sim_type_id = st.id
            LEFT JOIN supplier_offer so ON so.variant_id = pv.id
                AND so.is_active = 1
                AND so.is_hidden_by_admin = 0
                AND (so.stock_qty - so.reserved_qty) > 0
            JOIN supplier sup ON so.supplier_id = sup.id
                AND sup.is_approved = 1
                AND sup.is_active = 1
            LEFT JOIN product_image pi ON p.id = pi.product_id AND pi.is_primary = 1
            LEFT JOIN market_benchmark_price mbp ON p.id = mbp.product_id
            WHERE p.is_active = 1 AND pv.is_active = 1
        """)

        # Фильтр по подкатегории
        subcategory_param = request.args.get('subcategory')
        where_conditions = []
        query_params = {}

        if subcategory_param:
            try:
                subcategory_id = int(subcategory_param)
                where_conditions.append("p.subcategory_id = :subcategory_id")
                query_params['subcategory_id'] = subcategory_id
            except ValueError:
                subcategory = s.query(Subcategory).filter(Subcategory.handle == subcategory_param).first()
                if subcategory:
                    where_conditions.append("p.subcategory_id = :subcategory_id")
                    query_params['subcategory_id'] = subcategory.id

        # Улучшенный поиск по названию, бренду и характеристикам
        if search:
            search_terms = search.lower().split()
            search_conditions = []

            for i, term in enumerate(search_terms):
                term_key = f"search_term_{i}"
                # Точный поиск
                search_condition = f"""(
                    LOWER(p.name) LIKE :{term_key} OR
                    LOWER(p.brand) LIKE :{term_key} OR
                    LOWER(m.label) LIKE :{term_key} OR
                    LOWER(c.label) LIKE :{term_key} OR
                    LOWER(st.label) LIKE :{term_key}
                )"""
                search_conditions.append(search_condition)
                query_params[term_key] = f"%{term}%"

                # Нечеткий поиск для обработки опечаток (убираем первую и последнюю букву)
                if len(term) > 4:
                    fuzzy_key1 = f"fuzzy1_term_{i}"
                    fuzzy_key2 = f"fuzzy2_term_{i}"
                    fuzzy_pattern1 = term[1:]     # Убираем первую букву
                    fuzzy_pattern2 = term[:-1]    # Убираем последнюю букву

                    fuzzy_condition = f"""(
                        LOWER(p.name) LIKE :{fuzzy_key1} OR LOWER(p.brand) LIKE :{fuzzy_key1} OR
                        LOWER(p.name) LIKE :{fuzzy_key2} OR LOWER(p.brand) LIKE :{fuzzy_key2}
                    )"""
                    search_conditions.append(fuzzy_condition)
                    query_params[fuzzy_key1] = f"%{fuzzy_pattern1}%"
                    query_params[fuzzy_key2] = f"%{fuzzy_pattern2}%"

            # Все поисковые термы должны найтись (точно или нечетко)
            if search_conditions:
                where_conditions.append("(" + " AND ".join(search_conditions) + ")")

        # Добавляем условия WHERE
        if where_conditions:
            additional_where = " AND " + " AND ".join(where_conditions)
            base_query = text(str(base_query) + additional_where + """
                GROUP BY pv.id, pv.product_id, pv.sku, p.name, p.brand, p.handle, p.description,
                         p.subcategory_id, m.label, c.label, st.label, pi.url, mbp.avg_market_price_rub
                HAVING MIN(so.price_rub) IS NOT NULL
                ORDER BY MIN(so.price_rub) ASC
            """)
        else:
            base_query = text(str(base_query) + """
                GROUP BY pv.id, pv.product_id, pv.sku, p.name, p.brand, p.handle, p.description,
                         p.subcategory_id, m.label, c.label, st.label, pi.url, mbp.avg_market_price_rub
                HAVING MIN(so.price_rub) IS NOT NULL
                ORDER BY MIN(so.price_rub) ASC
            """)

        # Пагинация
        page = int(request.args.get('page', 1))
        per_page = int(request.args.get('limit', request.args.get('per_page', 30)))
        offset = (page - 1) * per_page

        # Выполняем запрос с пагинацией
        paginated_query = text(str(base_query) + f" LIMIT {per_page} OFFSET {offset}")
        variants_data = s.execute(paginated_query, query_params).fetchall()

        # Подсчитываем общее количество
        count_query = text("""
            SELECT COUNT(DISTINCT pv.id)
            FROM product_variant pv
            JOIN product p ON pv.product_id = p.id
            LEFT JOIN memory m ON pv.memory_id = m.id
            LEFT JOIN color c ON pv.color_id = c.id
            LEFT JOIN sim_type st ON pv.sim_type_id = st.id
            LEFT JOIN supplier_offer so ON so.variant_id = pv.id
                AND so.is_active = 1
                AND so.is_hidden_by_admin = 0
                AND (so.stock_qty - so.reserved_qty) > 0
            JOIN supplier sup ON so.supplier_id = sup.id
                AND sup.is_approved = 1
                AND sup.is_active = 1
            WHERE p.is_active = 1 AND pv.is_active = 1
        """ + (" AND " + " AND ".join(where_conditions) if where_conditions else ""))

        total_count = s.execute(count_query, query_params).scalar() or 0
        total_pages = (total_count + per_page - 1) // per_page if total_count > 0 else 1

        # Формируем результат
        variants = []
        for row in variants_data:
            # Формируем название с характеристиками
            variant_name = row.product_name
            characteristics = []
            if row.memory:
                characteristics.append(row.memory)
            if row.color:
                characteristics.append(row.color)
            if row.sim_type:
                characteristics.append(row.sim_type)

            if characteristics:
                variant_name += f" ({', '.join(characteristics)})"

            variants.append({
                'variant_id': row.variant_id,
                'product_id': row.product_id,
                'sku': row.sku,
                'name': variant_name,
                'base_name': row.product_name,
                'brand': row.brand,
                'product_handle': row.product_handle,
                'description': row.description,
                'subcategory_id': row.subcategory_id,
                'memory': row.memory,
                'color': row.color,
                'sim_type': row.sim_type,
                'min_price_rub': int(row.min_price) if row.min_price else 0,
                'total_stock': int(row.total_stock) if row.total_stock else 0,
                'image_url': row.image_url,
                'market_price_rub': int(row.market_price_rub) if row.market_price_rub else None,
                'handle': f"{row.product_handle}_variant_{row.variant_id}"
            })

        return jsonify({
            'variants': variants,
            'total_count': total_count,
            'total_pages': total_pages,
            'current_page': page,
            'per_page': per_page
        })

    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()

@app.route('/api/v1/search/suggestions', methods=['GET'])
def get_search_suggestions():
    """Получить предложения для автодополнения поиска"""
    s = Session()
    try:
        query = request.args.get('q', '').strip().lower()
        if len(query) < 3:
            return jsonify({'suggestions': []})

        suggestions = []

        # Поиск по товарам
        product_query = text("""
            SELECT DISTINCT p.name, p.handle, 'product' as type
            FROM product p
            WHERE p.is_active = 1
            AND LOWER(p.name) LIKE :query
            LIMIT 5
        """)
        product_results = s.execute(product_query, {'query': f'%{query}%'}).fetchall()

        for row in product_results:
            suggestions.append({
                'type': 'product',
                'title': row.name,
                'value': row.name,
                'handle': row.handle
            })

        # Поиск по категориям
        category_query = text("""
            SELECT DISTINCT c.name, c.handle, 'category' as type
            FROM category c
            WHERE LOWER(c.name) LIKE :query
            LIMIT 3
        """)
        category_results = s.execute(category_query, {'query': f'%{query}%'}).fetchall()

        for row in category_results:
            suggestions.append({
                'type': 'category',
                'title': row.name,
                'value': row.handle,
                'category': 'Категория'
            })

        # Поиск по подкатегориям
        subcategory_query = text("""
            SELECT DISTINCT sc.name, sc.handle, 'category' as type
            FROM subcategory sc
            WHERE LOWER(sc.name) LIKE :query
            LIMIT 3
        """)
        subcategory_results = s.execute(subcategory_query, {'query': f'%{query}%'}).fetchall()

        for row in subcategory_results:
            suggestions.append({
                'type': 'category',
                'title': row.name,
                'value': row.handle,
                'category': 'Подкатегория'
            })

        # Поиск по характеристикам (память, цвет, тип SIM)
        memory_query = text("""
            SELECT DISTINCT m.label, 'characteristic' as type
            FROM memory m
            WHERE LOWER(m.label) LIKE :query
            LIMIT 3
        """)
        memory_results = s.execute(memory_query, {'query': f'%{query}%'}).fetchall()

        for row in memory_results:
            suggestions.append({
                'type': 'characteristic',
                'title': row.label,
                'value': row.label,
                'category': 'Память'
            })

        color_query = text("""
            SELECT DISTINCT c.label, 'characteristic' as type
            FROM color c
            WHERE LOWER(c.label) LIKE :query
            LIMIT 3
        """)
        color_results = s.execute(color_query, {'query': f'%{query}%'}).fetchall()

        for row in color_results:
            suggestions.append({
                'type': 'characteristic',
                'title': row.label,
                'value': row.label,
                'category': 'Цвет'
            })

        sim_query = text("""
            SELECT DISTINCT st.label, 'characteristic' as type
            FROM sim_type st
            WHERE LOWER(st.label) LIKE :query
            LIMIT 3
        """)
        sim_results = s.execute(sim_query, {'query': f'%{query}%'}).fetchall()

        for row in sim_results:
            suggestions.append({
                'type': 'characteristic',
                'title': row.label,
                'value': row.label,
                'category': 'SIM'
            })

        return jsonify({'suggestions': suggestions})

    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()

@app.route('/api/v1/catalog/products', methods=['GET'])
def get_products():
    """Получить список продуктов"""
    s = Session()
    try:
        # Поиск
        search = request.args.get('search')
        if search:
            return get_search_products(search, s)

        # Базовый запрос с джойном для получения категорий
        query = s.query(Product, Subcategory, Category).join(
            Subcategory, Product.subcategory_id == Subcategory.id
        ).join(
            Category, Subcategory.category_id == Category.id
        ).filter(Product.is_active == True)

        # Фильтр по подкатегории (поддерживает как ID, так и handle)
        subcategory_param = request.args.get('subcategory')
        if subcategory_param:
            # Пробуем сначала как число (ID), затем как строку (handle)
            try:
                subcategory_id = int(subcategory_param)
                query = query.filter(Product.subcategory_id == subcategory_id)
            except ValueError:
                # Это handle, ищем подкатегорию по handle
                subcategory = s.query(Subcategory).filter(Subcategory.handle == subcategory_param).first()
                if subcategory:
                    query = query.filter(Product.subcategory_id == subcategory.id)

        # Пагинация
        page = int(request.args.get('page', 1))
        per_page = int(request.args.get('limit', request.args.get('per_page', 30)))

        # Сначала получаем все товары с доступными предложениями
        all_products = query.all()

        products_with_offers = []
        for prod, subcategory, category in all_products:
            # Проверяем наличие доступных предложений
            min_price_query = s.query(func.min(SupplierOffer.price_rub)).join(ProductVariant).join(Supplier).filter(
                ProductVariant.product_id == prod.id,
                ProductVariant.is_active == True,
                SupplierOffer.is_active == True,
                SupplierOffer.is_hidden_by_admin == False,
                Supplier.is_approved == True,
                Supplier.is_active == True,
                (SupplierOffer.stock_qty - SupplierOffer.reserved_qty) > 0
            ).scalar()

            # Пропускаем товары без доступных предложений
            if min_price_query:
                products_with_offers.append((prod, subcategory, category))

        # Подсчитываем реальное количество товаров с учетом доступности
        total_count = len(products_with_offers)
        total_pages = (total_count + per_page - 1) // per_page if total_count > 0 else 1

        # Применяем пагинацию к отфильтрованному списку
        offset = (page - 1) * per_page
        products = products_with_offers[offset:offset + per_page]


        # Создаем отдельные товары для каждой комбинации вариантов
        all_variants = []

        for prod, subcategory, category in products:
            # Получаем рыночную цену для товара
            market_price_query = s.query(MarketBenchmarkPrice.avg_market_price_rub).filter(
                MarketBenchmarkPrice.product_id == prod.id
            ).order_by(MarketBenchmarkPrice.price_date.desc()).first()

            market_price = market_price_query.avg_market_price_rub if market_price_query else None

            # Получаем все варианты товара с их характеристиками
            variants_query = s.execute(text("""
                SELECT DISTINCT
                    pv.id as variant_id,
                    m.label as memory,
                    c.label as color,
                    st.label as sim_type,
                    pv.sku
                FROM product_variant pv
                LEFT JOIN memory m ON pv.memory_id = m.id
                LEFT JOIN color c ON pv.color_id = c.id
                LEFT JOIN sim_type st ON pv.sim_type_id = st.id
                WHERE pv.product_id = :product_id AND pv.is_active = 1
                ORDER BY m.label, c.label, st.label
            """), {'product_id': prod.id}).fetchall()

            # Получаем все изображения товара
            images_query = s.query(ProductImage.url).filter(ProductImage.product_id == prod.id).all()

            if images_query:
                base_images = [img.url for img in images_query]
            else:
                base_images = [f'https://via.placeholder.com/300x300/CCCCCC/FFFFFF?text={prod.name[:10]}']

            # Если есть варианты, создаем отдельную карточку для каждого
            if variants_query:
                for idx, variant in enumerate(variants_query):
                    # Создаем уникальные изображения для каждого варианта
                    variant_images = base_images.copy()
                    variant_images.extend([
                        f'https://via.placeholder.com/500x500/4CAF50/FFFFFF?text={variant.memory or "Standard"}+View',
                        f'https://via.placeholder.com/500x500/2196F3/FFFFFF?text={variant.color or "Default"}+Detail',
                        f'https://via.placeholder.com/500x500/FF9800/FFFFFF?text={variant.sim_type or "SIM"}+Close'
                    ])

                    # Формируем название с характеристиками
                    variant_name = prod.name
                    variant_specs = []
                    if variant.memory:
                        variant_specs.append(variant.memory)
                    if variant.color:
                        variant_specs.append(variant.color)
                    if variant.sim_type:
                        variant_specs.append(variant.sim_type)

                    if variant_specs:
                        variant_name += f" ({', '.join(variant_specs)})"

                    # Получаем цену и остаток из предложений поставщиков
                    offer_query = s.query(SupplierOffer).filter(
                        SupplierOffer.variant_id == variant.variant_id,
                        SupplierOffer.is_active == True,
                        SupplierOffer.is_hidden_by_admin == False
                    ).order_by(SupplierOffer.price_rub.asc()).first()

                    if offer_query:
                        variant_price = float(offer_query.price_rub)
                        variant_stock = max(0, offer_query.stock_qty - offer_query.reserved_qty)
                    else:
                        variant_price = 0
                        variant_stock = 0

                    # Собираем все варианты этого продукта для селектора в модальном окне
                    all_product_variants = []
                    for v in variants_query:
                        # Получаем цену из предложений поставщиков для каждого варианта
                        v_offer_query = s.query(SupplierOffer).filter(
                            SupplierOffer.variant_id == v.variant_id,
                            SupplierOffer.is_active == True,
                            SupplierOffer.is_hidden_by_admin == False
                        ).order_by(SupplierOffer.price_rub.asc()).first()

                        if v_offer_query:
                            v_price = float(v_offer_query.price_rub)
                            v_stock = max(0, v_offer_query.stock_qty - v_offer_query.reserved_qty)
                        else:
                            v_price = 0
                            v_stock = 0

                        all_product_variants.append({
                            'variant_id': v.variant_id,
                            'memory': v.memory,
                            'color': v.color,
                            'sim_type': v.sim_type,
                            'sku': v.sku,
                            'price': v_price,
                            'available': v_stock
                        })

                    all_variants.append({
                        'id': f"{prod.id}_{variant.variant_id}",
                        'base_product_id': prod.id,
                        'name': variant_name,
                        'base_name': prod.name,
                        'category_name': category.name,
                        'handle': f"{prod.handle}_{variant.variant_id}",
                        'description': prod.description,
                        'image_url': variant_images[0],
                        'image_urls': variant_images,
                        'min_price_rub': variant_price,
                        'market_price_rub': market_price,
                        'total_available': variant_stock,
                        'category': prod.subcategory_id,
                        'specifications': [
                            f"Память: {variant.memory}" if variant.memory else None,
                            f"Цвет: {variant.color}" if variant.color else None,
                            f"SIM: {variant.sim_type}" if variant.sim_type else None
                        ],
                        'current_variant': {
                            'variant_id': variant.variant_id,
                            'memory': variant.memory,
                            'color': variant.color,
                            'sim_type': variant.sim_type,
                            'sku': variant.sku
                        },
                        'all_variants': all_product_variants,
                        'memories': list(set([v.memory for v in variants_query if v.memory])),
                        'colors': list(set([v.color for v in variants_query if v.color])),
                        'sim_types': list(set([v.sim_type for v in variants_query if v.sim_type]))
                    })
            else:
                # Если нет вариантов, создаем базовый товар
                base_images = base_images.copy()
                base_images.extend([
                    f'https://via.placeholder.com/500x500/4CAF50/FFFFFF?text=Standard+View',
                    f'https://via.placeholder.com/500x500/2196F3/FFFFFF?text=Details',
                    f'https://via.placeholder.com/500x500/FF9800/FFFFFF?text=Close'
                ])

                all_variants.append({
                    'id': prod.id,
                    'base_product_id': prod.id,
                    'name': prod.name,
                    'base_name': prod.name,
                    'category_name': category.name,
                    'handle': prod.handle,
                    'description': prod.description,
                    'image_url': base_images[0],
                    'image_urls': base_images,
                    'min_price_rub': get_min_price_for_product(s, prod.id) or 0,
                    'market_price_rub': market_price,
                    'total_available': get_total_stock_for_product(s, prod.id) or 0,
                    'category': prod.subcategory_id,
                    'specifications': ['Базовая модель'],
                    'current_variant': None,
                    'all_variants': [],
                    'memories': [],
                    'colors': [],
                    'sim_types': []
                })

        result = all_variants

        # Обновляем подсчет с учетом количества вариантов
        actual_total = len(result)

        return jsonify({
            'products': result,
            'total_count': actual_total,
            'total_pages': max(1, (actual_total + per_page - 1) // per_page),
            'current_page': page,
            'per_page': per_page
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()

def get_search_products(search, s):
    """Поиск продуктов по названию, бренду и уникальным признакам"""
    try:
        search_lower = func.lower(search)

        # Поиск товаров по названию и характеристикам вариантов
        products_query = s.query(Product, Subcategory, Category).join(ProductVariant).outerjoin(Memory).outerjoin(Color).outerjoin(SimType).join(
            Subcategory, Product.subcategory_id == Subcategory.id
        ).join(
            Category, Subcategory.category_id == Category.id
        ).filter(
            Product.is_active == True,
            or_(
                func.lower(Product.name).contains(search_lower),
                func.lower(Memory.label).contains(search_lower),
                func.lower(Color.label).contains(search_lower),
                func.lower(SimType.label).contains(search_lower)
            )
        ).distinct().limit(20)

        products = products_query.all()

        result = []
        for prod, subcategory, category in products:
            # Получаем рыночную цену для товара
            market_price_query = s.query(MarketBenchmarkPrice.avg_market_price_rub).filter(
                MarketBenchmarkPrice.product_id == prod.id
            ).order_by(MarketBenchmarkPrice.price_date.desc()).first()

            market_price = market_price_query.avg_market_price_rub if market_price_query else None

            # Получаем минимальную цену с учетом фильтров видимости и статуса продавцов
            min_price_query = s.query(func.min(SupplierOffer.price_rub)).join(ProductVariant).join(Supplier).filter(
                ProductVariant.product_id == prod.id,
                ProductVariant.is_active == True,
                SupplierOffer.is_active == True,
                SupplierOffer.is_hidden_by_admin == False,
                Supplier.is_approved == True,
                Supplier.is_active == True,
                (SupplierOffer.stock_qty - SupplierOffer.reserved_qty) > 0
            ).scalar()

            # Пропускаем товары без доступных предложений
            if not min_price_query:
                continue

            # Получаем количество в наличии
            stock_query = s.query(func.sum(SupplierOffer.stock_qty - SupplierOffer.reserved_qty)).join(ProductVariant).join(Supplier).filter(
                ProductVariant.product_id == prod.id,
                ProductVariant.is_active == True,
                SupplierOffer.is_active == True,
                SupplierOffer.is_hidden_by_admin == False,
                Supplier.is_approved == True,
                Supplier.is_active == True,
                (SupplierOffer.stock_qty - SupplierOffer.reserved_qty) > 0
            ).scalar()

            stock = stock_query if stock_query else 0

            result.append({
                'id': prod.id,
                'name': prod.name,
                'category_name': category.name,
                'handle': prod.handle,
                'subcategory_id': prod.subcategory_id,
                'description': prod.description,
                'price': int(min_price_query),
                'market_price_rub': market_price,
                'stock': stock,
                'badge': None,
                'category': prod.subcategory_id,
                'trendingMetric': 'Найдено по запросу'
            })

        return jsonify(result)
    except Exception as e:
        return jsonify({'error': str(e)}), 500


@app.route('/api/v1/user/commission-info', methods=['GET'])
def get_user_commission_info():
    """Получить информацию о комиссии для текущего пользователя"""
    # Проверяем авторизацию, но не требуем её обязательно
    user_id = None
    auth_header = request.headers.get("Authorization", "")

    if auth_header.startswith("Bearer "):
        token = auth_header.split(" ", 1)[1].strip()
        try:
            payload = _jwt_decode(token)
            user_id = int(payload.get("sub"))
        except:
            # Игнорируем ошибки токена для гостей
            pass

    session = Session()
    try:
        # Получаем политику комиссий
        policy = get_policy(session)

        # Если пользователь не авторизован - возвращаем базовую комиссию
        if not user_id:
            return jsonify({
                'has_subscription': False,
                'commission_percent': float(policy.base),  # Стартовый процент для новых пользователей
                'min_fee': float(policy.min_fee),
                'max_fee': float(policy.max_fee),
                'lifetime_orders': 0,
                'is_guest': True
            })

        # Получаем активную подписку
        sub_pct = get_active_subscription_pct(session, user_id)

        # Получаем прогресс пользователя
        prog = session.get(UserCommissionProgress, user_id)
        lifetime_orders = int(prog.total_items_ordered) if prog else 0

        if sub_pct is not None:
            # Пользователь с подпиской
            return jsonify({
                'has_subscription': True,
                'commission_percent': float(sub_pct),
                'min_fee': 0,  # Для подписки нет минимальной комиссии
                'max_fee': float(policy.max_fee),
                'lifetime_orders': lifetime_orders
            })
        else:
            # Обычный пользователь - рассчитываем по лестнице
            current_step_index = lifetime_orders + 1  # Следующий заказ

            # Рассчитываем текущий процент согласно лестнице
            from decimal import Decimal
            base = Decimal(str(policy.base))
            step = Decimal(str(policy.step))
            floor = Decimal(str(policy.floor))

            current_percent = base
            step_counter = 1
            while step_counter < current_step_index and current_percent > floor:
                current_percent -= step
                step_counter += 1

            # Убеждаемся, что не ниже минимума
            current_percent = max(current_percent, floor)

            return jsonify({
                'has_subscription': False,
                'commission_percent': float(current_percent),
                'min_fee': float(policy.min_fee),
                'max_fee': float(policy.max_fee),
                'lifetime_orders': lifetime_orders,
                'next_discount_at': lifetime_orders + 1 if current_percent > floor else None
            })
    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        session.close()


@app.route('/api/v1/catalog/products/<int:product_id>', methods=['GET'])
def get_product_by_id(product_id):
    """Получить продукт по ID"""
    s = Session()
    try:
        product = s.query(Product).filter(
            Product.id == product_id,
            Product.is_active == True
        ).first()

        if not product:
            return jsonify({'error': 'Product not found'}), 404

        # Получаем минимальную цену для продукта
        min_price_query = s.query(func.min(SupplierOffer.price_rub)).join(ProductVariant).filter(
            ProductVariant.product_id == product.id,
            SupplierOffer.is_active == True
        ).scalar()

        min_price = min_price_query if min_price_query else 50000

        # Получаем общее количество в наличии
        stock_query = s.query(func.sum(SupplierOffer.stock_qty - SupplierOffer.reserved_qty)).join(ProductVariant).filter(
            ProductVariant.product_id == product.id,
            SupplierOffer.is_active == True,
            (SupplierOffer.stock_qty - SupplierOffer.reserved_qty) > 0
        ).scalar()

        stock = stock_query if stock_query else 0

        # Создаем правильное описание на русском языке
        if not product.description or len(product.description.strip()) == 0:
            description = f"Смартфон {product.brand} {product.name} - высококачественный товар с отличными характеристиками и современными технологиями."
        else:
            # Если есть описание но оно повреждено, заменяем на стандартное
            try:
                # Проверяем что описание читаемое
                test_desc = product.description.encode('utf-8').decode('utf-8')
                if '╨' in test_desc or '╤' in test_desc:  # Признаки поврежденной кодировки
                    description = f"Смартфон {product.brand} {product.name} - высококачественный товар с отличными характеристиками и современными технологиями."
                else:
                    description = product.description
            except:
                description = f"Смартфон {product.brand} {product.name} - высококачественный товар с отличными характеристиками и современными технологиями."

        # Получаем историю цен за последние 7 дней
        price_history = s.execute(text("""
            SELECT price_date, price_rub
            FROM product_daily_price
            WHERE product_id = :product_id
            ORDER BY price_date DESC
            LIMIT 7
        """), {'product_id': product_id}).fetchall()

        price_history_data = [
            {"date": row.price_date.isoformat(), "price_rub": int(row.price_rub)}
            for row in reversed(price_history)
        ]

        result = {
            'id': product.id,
            'name': product.name,
            'brand': product.brand,
            'handle': product.handle,
            'subcategory_id': product.subcategory_id,
            'description': description,
            'price': int(min_price),
            'min_price_rub': int(min_price),
            'stock': max(int(stock), 1),  # Минимум 1 для демонстрации
            'badge': None,
            'category': product.subcategory_id,
            'trendingMetric': 'Популярный товар',
            'images': [],
            'specifications': {},
            'priceHistory': price_history_data
        }

        return jsonify(result)
    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()



# Popular Products API
@app.route('/api/v1/catalog/popular')
def get_popular_products():
    """Get popular products with market prices"""
    s = Session()
    try:
        # Получаем популярные товары с минимальными ценами и рыночными ценами
        # ВАЖНО: учитываем только активные предложения от одобренных поставщиков, не скрытые админом
        popular_query = text("""
            SELECT
                p.id,
                p.name,
                p.brand,
                p.handle,
                p.description,
                pp.position,
                MIN(so.price_rub) as our_price,
                COALESCE(MAX(mbp.avg_market_price_rub), MIN(so.price_rub) * 1.2) as market_price,
                CASE
                    WHEN MAX(mbp.avg_market_price_rub) IS NOT NULL THEN
                        ROUND(((MAX(mbp.avg_market_price_rub) - MIN(so.price_rub)) / MAX(mbp.avg_market_price_rub)) * 100, 1)
                    ELSE
                        ROUND(((MIN(so.price_rub) * 1.2 - MIN(so.price_rub)) / (MIN(so.price_rub) * 1.2)) * 100, 1)
                END as discount_percent,
                SUM(so.available_qty) as stock,
                COUNT(DISTINCT pv.id) as variants_count
            FROM popular_products pp
            JOIN product p ON pp.product_id = p.id AND p.is_active = 1
            JOIN product_variant pv ON p.id = pv.product_id AND pv.is_active = 1
            JOIN supplier_offer so ON pv.id = so.variant_id
                AND so.is_active = 1
                AND so.is_hidden_by_admin = 0
                AND so.available_qty > 0
            JOIN supplier s ON so.supplier_id = s.id
                AND s.is_approved = 1
                AND s.is_active = 1
            LEFT JOIN market_benchmark_price mbp ON p.id = mbp.product_id
            WHERE pp.is_active = 1
            GROUP BY p.id, p.name, p.brand, p.handle, p.description, pp.position
            HAVING SUM(so.available_qty) > 0
            ORDER BY pp.position
        """)

        popular_data = s.execute(popular_query).fetchall()

        result = {
            'items': []
        }

        for row in popular_data:
            # Получаем варианты товара для характеристик
            variants_query = text("""
                SELECT DISTINCT
                    m.label as memory,
                    c.label as color
                FROM product_variant pv
                JOIN memory m ON pv.memory_id = m.id
                JOIN color c ON pv.color_id = c.id
                WHERE pv.product_id = :product_id AND pv.is_active = TRUE
                ORDER BY m.label, c.label
            """)

            variants = s.execute(variants_query, {'product_id': row.id}).fetchall()

            # Формируем строку характеристик
            memories = sorted(list(set([v.memory for v in variants])))
            colors = sorted(list(set([v.color for v in variants])))

            specifications = []
            if memories:
                specifications.append(f"Память: {', '.join(memories)}")
            if colors:
                specifications.append(f"Цвета: {', '.join(colors)}")

            item = {
                'id': row.id,
                'name': row.name,
                'brand': row.brand,
                'handle': row.handle,
                'description': row.description,
                'position': row.position,
                'our_price': int(row.our_price),
                'market_price': int(row.market_price) if row.market_price else None,
                'discount_percent': float(row.discount_percent) if row.discount_percent else None,
                'stock': int(row.stock),
                'variants_count': int(row.variants_count),
                'specifications': specifications,
                'badge': 'popular'
            }

            result['items'].append(item)

        return jsonify(result)

    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()

# Pricing API
@app.route('/api/v1/pricing/config')
def get_pricing_config():
    """Get current pricing configuration"""
    s = Session()
    try:
        commission_policy = s.query(CommissionPolicy).order_by(CommissionPolicy.active_from.desc()).first()
        subscription_plans = s.query(SubscriptionPlan).filter_by(is_active=True).all()

        result = {
            'commission': {},
            'subscriptions': []
        }

        if commission_policy:
            result['commission'] = {
                'base_percent': float(commission_policy.base_percent),
                'per_item_decrement_pct': float(commission_policy.per_item_decrement_pct),
                'floor_percent': float(commission_policy.floor_percent),
                'min_fee_rub': int(commission_policy.min_fee_rub),
                'max_fee_rub': int(commission_policy.max_fee_rub)
            }

        for plan in subscription_plans:
            result['subscriptions'].append({
                'id': plan.id,
                'code': plan.code,
                'name': plan.name,
                'price_rub': int(plan.price_rub),
                'commission_percent': float(plan.commission_percent),
                'duration_days': plan.duration_days
            })

        return jsonify(result)
    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()


try:
    ShoppingCart = Base.classes.shopping_cart
    ShoppingCartItem = Base.classes.shopping_cart_item
    Memory = Base.classes.memory
    Color = Base.classes.color
    SimType = Base.classes.sim_type
except AttributeError as e:
    print(f"[WARNING] Could not map cart-related tables: {e}")
    ShoppingCart = None
    ShoppingCartItem = None
    Memory = None
    Color = None
    SimType = None


@app.route('/api/v1/cart', methods=['GET'])
@auth_required
def get_cart():
    """Get user's cart with all items and pricing"""
    s = Session()
    try:
        user_id = request.user_id

        cart = s.query(ShoppingCart).filter(ShoppingCart.user_id == user_id).first()

        if not cart or not cart.id:
            return jsonify({
                'items': [],
                'total_price': 0,
                'total_commission': 0,
                'grand_total': 0
            })

        cart_items_query = text("""
            SELECT
                sci.id,
                sci.variant_id,
                sci.qty,
                pv.product_id,
                p.name as product_name,
                p.brand,
                p.handle,
                m.label as memory,
                c.label as color,
                st.label as sim_type,
                MIN(so.price_rub) as unit_price,
                pi.url as image_url
            FROM shopping_cart_item sci
            JOIN product_variant pv ON sci.variant_id = pv.id
            JOIN product p ON pv.product_id = p.id
            LEFT JOIN memory m ON pv.memory_id = m.id
            LEFT JOIN color c ON pv.color_id = c.id
            LEFT JOIN sim_type st ON pv.sim_type_id = st.id
            LEFT JOIN supplier_offer so ON so.variant_id = pv.id
                AND so.is_active = 1
                AND so.is_hidden_by_admin = 0
                AND (so.stock_qty - so.reserved_qty) > 0
            LEFT JOIN supplier sup ON so.supplier_id = sup.id
                AND sup.is_approved = 1
                AND sup.is_active = 1
            LEFT JOIN product_image pi ON p.id = pi.product_id AND pi.is_primary = 1
            WHERE sci.cart_id = :cart_id
            GROUP BY sci.id, sci.variant_id, sci.qty, pv.product_id,
                     p.name, p.brand, p.handle, m.label, c.label, st.label, pi.url
        """)

        items_data = s.execute(cart_items_query, {'cart_id': cart.id}).fetchall()

        items = []
        total_price = 0

        for row in items_data:
            if row.unit_price is None:
                continue

            item_price = float(row.unit_price)
            item_total = item_price * row.qty
            total_price += item_total

            characteristics = []
            if row.memory:
                characteristics.append(row.memory)
            if row.color:
                characteristics.append(row.color)
            if row.sim_type:
                characteristics.append(row.sim_type)

            display_name = row.product_name
            if characteristics:
                display_name = f"{row.product_name} ({', '.join(characteristics)})"

            items.append({
                'id': row.id,
                'variant_id': row.variant_id,
                'product_name': row.product_name,
                'brand': row.brand,
                'display_name': display_name,
                'handle': row.handle,
                'memory': row.memory,
                'color': row.color,
                'sim_type': row.sim_type,
                'unit_price': item_price,
                'qty': row.qty,
                'total_price': item_total,
                'image_url': row.image_url
            })

        policy = get_policy(s)
        sub_pct = get_active_subscription_pct(s, user_id)
        prog = s.get(UserCommissionProgress, user_id)
        lifetime = int(prog.total_items_ordered) if prog else 0

        order_items = [{'unit_price': item['unit_price'], 'qty': item['qty']} for item in items]
        total_commission, per_line_fees, _, _, _ = calc_service_fee_for_order(
            order_items, policy, sub_pct, lifetime
        )

        # Add commission to each item
        for i, item in enumerate(items):
            if i < len(per_line_fees):
                item['commission'] = per_line_fees[i] / item['qty']  # Commission per unit
            else:
                item['commission'] = 0

        return jsonify({
            'items': items,
            'total_price': total_price,
            'total_commission': total_commission,
            'grand_total': total_price + total_commission,
            'has_subscription': sub_pct is not None
        })

    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()


@app.route('/api/v1/cart/add', methods=['POST'])
@auth_required
def add_to_cart():
    """Add item to cart"""
    s = Session()
    try:
        data = request.get_json(force=True)
        variant_id = int(data.get('variant_id'))
        qty = int(data.get('qty', 1))
        user_id = request.user_id

        if qty <= 0:
            abort(400, 'qty must be positive')

        cart = s.query(ShoppingCart).filter(ShoppingCart.user_id == user_id).first()

        if not cart:
            cart = ShoppingCart(user_id=user_id)
            s.add(cart)
            s.flush()

        # Проверяем точно ли такой же вариант уже есть в корзине
        # Добавляем отладочную информацию
        variant_info_query = text("""
            SELECT pv.id as variant_id, pv.product_id, p.name as product_name,
                   m.label as memory, c.label as color, st.label as sim_type
            FROM product_variant pv
            JOIN product p ON pv.product_id = p.id
            LEFT JOIN memory m ON pv.memory_id = m.id
            LEFT JOIN color c ON pv.color_id = c.id
            LEFT JOIN sim_type st ON pv.sim_type_id = st.id
            WHERE pv.id = :variant_id
        """)

        variant_info = s.execute(variant_info_query, {'variant_id': variant_id}).first()

        if not variant_info:
            abort(400, f'Variant {variant_id} not found')

        # Отладочная информация
        cart_logger.info(f"Adding to cart: variant_id={variant_id}, product_id={variant_info.product_id}, "
                        f"product_name='{variant_info.product_name}', "
                        f"characteristics: {variant_info.memory}/{variant_info.color}/{variant_info.sim_type}")

        # Ищем ТОЧНО такой же вариант в корзине
        existing_item = s.query(ShoppingCartItem).filter(
            ShoppingCartItem.cart_id == cart.id,
            ShoppingCartItem.variant_id == variant_id
        ).first()

        if existing_item:
            cart_logger.info(f"Found existing item in cart, updating quantity from {existing_item.qty} to {existing_item.qty + qty}")
            existing_item.qty += qty
        else:
            cart_logger.info(f"Adding new item to cart")
            new_item = ShoppingCartItem(
                cart_id=cart.id,
                variant_id=variant_id,
                qty=qty
            )
            s.add(new_item)

            # Проверим что в корзине сейчас
            current_cart_query = text("""
                SELECT sci.variant_id, pv.product_id, p.name as product_name,
                       m.label as memory, c.label as color, st.label as sim_type, sci.qty
                FROM shopping_cart_item sci
                JOIN product_variant pv ON sci.variant_id = pv.id
                JOIN product p ON pv.product_id = p.id
                LEFT JOIN memory m ON pv.memory_id = m.id
                LEFT JOIN color c ON pv.color_id = c.id
                LEFT JOIN sim_type st ON pv.sim_type_id = st.id
                WHERE sci.cart_id = :cart_id
            """)
            current_items = s.execute(current_cart_query, {'cart_id': cart.id}).fetchall()
            cart_logger.info(f"Current cart contents: {[(item.variant_id, item.product_id, item.product_name, f'{item.memory}/{item.color}/{item.sim_type}', item.qty) for item in current_items]}")

        s.commit()
        return jsonify({'success': True})

    except Exception as e:
        s.rollback()
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()


@app.route('/api/v1/cart/update/<int:item_id>', methods=['PATCH'])
@auth_required
def update_cart_item(item_id):
    """Update cart item quantity"""
    s = Session()
    try:
        data = request.get_json(force=True)
        qty = int(data.get('qty'))
        user_id = request.user_id

        item = s.query(ShoppingCartItem).join(ShoppingCart).filter(
            ShoppingCartItem.id == item_id,
            ShoppingCart.user_id == user_id
        ).first()

        if not item:
            abort(404, 'item not found')

        if qty <= 0:
            s.delete(item)
        else:
            item.qty = qty

        s.commit()
        return jsonify({'success': True})

    except Exception as e:
        s.rollback()
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()


@app.route('/api/v1/cart/remove/<int:item_id>', methods=['DELETE'])
@auth_required
def remove_from_cart(item_id):
    """Remove item from cart"""
    s = Session()
    try:
        user_id = request.user_id

        item = s.query(ShoppingCartItem).join(ShoppingCart).filter(
            ShoppingCartItem.id == item_id,
            ShoppingCart.user_id == user_id
        ).first()

        if not item:
            abort(404, 'item not found')

        s.delete(item)
        s.commit()

        return jsonify({'success': True})

    except Exception as e:
        s.rollback()
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()


@app.route('/api/v1/cart/clear', methods=['POST'])
@auth_required
def clear_cart():
    """Clear all items from cart"""
    s = Session()
    try:
        user_id = request.user_id

        cart = s.query(ShoppingCart).filter(ShoppingCart.user_id == user_id).first()

        if cart:
            s.query(ShoppingCartItem).filter(ShoppingCartItem.cart_id == cart.id).delete()
            s.commit()

        return jsonify({'success': True})

    except Exception as e:
        s.rollback()
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()

# --- WISHLIST API ---

@app.route('/api/v1/wishlist', methods=['GET'])
@auth_required
def get_wishlist():
    """Получить список избранных товаров пользователя"""

    s = Session()
    try:
        user_id = request.user_id

        # Получаем wishlist пользователя с информацией о товарах
        query = text("""
            SELECT
                w.id as wishlist_id,
                w.variant_id,
                w.created_at,
                pv.id as variant_id,
                pv.sku,
                p.id as product_id,
                p.name as product_name,
                p.brand,
                p.handle as product_handle,
                p.description,
                m.label as memory,
                c.label as color,
                st.label as sim_type,
                MIN(so.price_rub) as min_price,
                SUM(CASE WHEN so.is_active = 1 THEN (so.stock_qty - so.reserved_qty) ELSE 0 END) as total_stock,
                pi.url as image_url
            FROM wishlist w
            JOIN product_variant pv ON w.variant_id = pv.id
            JOIN product p ON pv.product_id = p.id
            LEFT JOIN memory m ON pv.memory_id = m.id
            LEFT JOIN color c ON pv.color_id = c.id
            LEFT JOIN sim_type st ON pv.sim_type_id = st.id
            LEFT JOIN supplier_offer so ON so.variant_id = pv.id AND so.is_active = 1
            LEFT JOIN product_image pi ON pi.product_id = p.id AND pi.is_primary = 1
            WHERE w.user_id = :user_id
            GROUP BY w.id, pv.id, p.id, m.id, c.id, st.id, pi.id
            ORDER BY w.created_at DESC
        """)

        wishlist_items = s.execute(query, {'user_id': user_id}).fetchall()

        items = []
        for row in wishlist_items:
            item = {
                'wishlist_id': row.wishlist_id,
                'variant_id': row.variant_id,
                'product_id': row.product_id,
                'product_name': row.product_name,
                'brand': row.brand,
                'memory': row.memory,
                'color': row.color,
                'sim_type': row.sim_type,
                'min_price_rub': int(row.min_price) if row.min_price else 0,
                'total_stock': int(row.total_stock) if row.total_stock else 0,
                'image_url': row.image_url,
                'handle': f"{row.product_handle}_variant_{row.variant_id}",
                'added_at': row.created_at
            }
            items.append(item)

        return jsonify({
            'items': items,
            'total_count': len(items)
        })

    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()


@app.route('/api/v1/wishlist/add', methods=['POST'])
@auth_required
def add_to_wishlist():
    """Добавить товар в избранное"""

    s = Session()
    try:
        user_id = request.user_id
        data = request.get_json()
        variant_id = data.get('variant_id')

        if not variant_id:
            return jsonify({'error': 'variant_id is required'}), 400

        # Проверяем существует ли вариант
        variant = s.query(ProductVariant).filter_by(id=variant_id).first()
        if not variant:
            return jsonify({'error': 'Product variant not found'}), 404

        # Проверяем, не добавлен ли уже товар в избранное
        existing = s.query(Wishlist).filter_by(
            user_id=user_id,
            variant_id=variant_id
        ).first()

        if existing:
            return jsonify({'error': 'Already in wishlist'}), 409

        # Добавляем в wishlist
        wishlist_item = Wishlist(
            user_id=user_id,
            variant_id=variant_id
        )
        s.add(wishlist_item)
        s.commit()

        return jsonify({'success': True, 'wishlist_id': wishlist_item.id})

    except Exception as e:
        s.rollback()
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()


@app.route('/api/v1/wishlist/remove/<int:variant_id>', methods=['DELETE'])
@auth_required
def remove_from_wishlist(variant_id):
    """Удалить товар из избранного"""

    s = Session()
    try:
        user_id = request.user_id

        # Находим и удаляем элемент wishlist
        wishlist_item = s.query(Wishlist).filter_by(
            user_id=user_id,
            variant_id=variant_id
        ).first()

        if not wishlist_item:
            return jsonify({'error': 'Item not found in wishlist'}), 404

        s.delete(wishlist_item)
        s.commit()

        return jsonify({'success': True})

    except Exception as e:
        s.rollback()
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()


@app.route('/api/v1/wishlist/check/<int:variant_id>', methods=['GET'])
@auth_required
def check_wishlist_status(variant_id):
    """Проверить находится ли товар в избранном"""

    s = Session()
    try:
        user_id = request.user_id

        wishlist_item = s.query(Wishlist).filter_by(
            user_id=user_id,
            variant_id=variant_id
        ).first()

        return jsonify({
            'in_wishlist': wishlist_item is not None,
            'wishlist_id': wishlist_item.id if wishlist_item else None
        })

    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()


@app.route('/api/v1/wishlist/clear', methods=['POST'])
@auth_required
def clear_wishlist():
    """Очистить весь wishlist пользователя"""

    s = Session()
    try:
        user_id = request.user_id

        # Удаляем все элементы wishlist пользователя
        s.query(Wishlist).filter_by(user_id=user_id).delete()
        s.commit()

        return jsonify({'success': True})

    except Exception as e:
        s.rollback()
        return jsonify({'error': str(e)}), 500
    finally:
        s.close()

# Frontend routes
@app.route('/')
def index():
    """Serve the main frontend page"""
    return app.send_static_file('frontend/public/index.html')

@app.route('/catalog')
def catalog():
    """Serve the main catalog page (ultra-catalog)"""
    return app.send_static_file('frontend/public/ultra-catalog.html')

@app.route('/ultra-catalog')
def ultra_catalog():
    """Redirect to main catalog for compatibility"""
    return app.send_static_file('frontend/public/ultra-catalog.html')

@app.route('/orders')
def orders():
    """Serve the orders page"""
    return app.send_static_file('frontend/public/orders.html')

@app.route('/profile')
def profile():
    """Serve the profile page"""
    return app.send_static_file('frontend/public/profile.html')


@app.route('/frontend/<path:path>')
def frontend_static(path):
    """Serve frontend static files"""
    return app.send_static_file(f'frontend/{path}')

# Catch-all route for SPA (Single Page Application)
@app.route('/<path:path>')
def catch_all(path):
    """Catch all other routes and serve appropriate pages"""
    # Exclude API routes
    if path.startswith('api/') or path.startswith('auth/'):
        return {'error': 'Not found'}, 404

    # Catalog routes
    if path.startswith('catalog'):
        return app.send_static_file('frontend/public/catalog.html')

    # Profile route
    if path == 'profile':
        return app.send_static_file('frontend/public/profile.html')

    # Default to main page
    return app.send_static_file('frontend/public/index.html')


# Настройка и запуск планировщика задач только в главном процессе
if __name__ == "__main__":
    # Инициализируем планировщик только в главном процессе
    if not os.environ.get('WERKZEUG_RUN_MAIN'):
        scheduler = BackgroundScheduler()
        scheduler.add_job(
            func=auto_cancel_expired_orders,
            trigger="interval",
            seconds=30,  # Проверяем каждые 30 секунд
            id='auto_cancel_orders',
            name='Автоотмена просроченных заказов'
        )

        # Добавляем задачу обновления комиссий раз в день
        scheduler.add_job(
            func=update_user_commissions,
            trigger="interval",
            hours=24,  # Проверяем раз в день
            id='update_commissions',
            name='Обновление комиссий пользователей'
        )

        try:
            scheduler.start()
            order_logger.info("Auto-cancellation scheduler started successfully")
        except Exception as e:
            order_logger.error(f"Failed to start scheduler: {e}")

        # Остановка планировщика при завершении приложения
        def shutdown_scheduler():
            try:
                scheduler.shutdown()
                order_logger.info("Auto-cancellation scheduler stopped")
            except Exception as e:
                order_logger.error(f"Error stopping scheduler: {e}")

        atexit.register(shutdown_scheduler)

    app.run(debug=True, port=5000)
