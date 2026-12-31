"""The rules of the business. Views only read input and call these."""
import uuid
from datetime import date as date_type
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError

from .models import (ZERO, Business, CashMove, Order, OrderItem, Payment, Product, Room, Shift, Stay, StockMove)

CENT, MICRO = Decimal("0.01"), Decimal("0.000001")


class Conflict(APIException):
    status_code = 409
    default_code = "conflict"


def fail(message):
    raise ValidationError({"detail": message})


def cents(value):
    return value.quantize(CENT, ROUND_HALF_UP)


def number(value, label, places=CENT, minimum=ZERO, above_zero=False):
    try:
        result = Decimal(str(value)).quantize(places, ROUND_HALF_UP)
        if not result.is_finite():
            raise ValueError
    except (InvalidOperation, ValueError, TypeError):
        fail(f"{label} must be a number.")
    if result < minimum or (above_zero and result == 0):
        fail(f"{label} must be more than zero." if above_zero else f"{label} is too low.")
    if abs(result) > 999_999_999:
        fail(f"{label} is too high.")
    return result


def text(value, limit, label="Text", required=False):
    result = str(value or "").strip()
    if required and not result:
        fail(f"{label} is needed.")
    if len(result) > limit:
        fail(f"{label} can have at most {limit} characters.")
    return result


def day(value, label):
    try:
        return date_type.fromisoformat(str(value))
    except ValueError:
        fail(f"{label} is not a valid date.")


def ident(value):
    """A record's number from the till, or None when it is not one."""
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def rows(value, label):
    if value is None:
        return []
    if not isinstance(value, list) or not all(isinstance(r, dict) for r in value):
        fail(f"{label} must be a list.")
    return value


def has(user, right):
    return user.has_perm(f"pos.{right}")


def need(user, right, doing):
    if not has(user, right):
        raise PermissionDenied(f"You do not have the right to {doing}. Ask a manager.")


def show_qty(product, qty):
    return f"{qty.quantize(Decimal('0.001')).normalize():f}{' kg' if product.unit == 'kg' else ''}"


# --- Shifts and payments ---------------------------------------------------

def open_shift_of(user):
    return Shift.objects.select_for_update().filter(user=user, closed_at=None).first()


def need_shift(user):
    need(user, "take_payment", "take payments")
    shift = open_shift_of(user)
    if not shift:
        raise Conflict("Open your cash shift first.", code="no_shift")
    return shift


def method_of(value):
    if value not in Payment.Method.values:
        fail("Choose cash, card or mobile money.")
    return value


def read_payments(raw):
    result = []
    for p in rows(raw, "Payments"):
        amount = number(p.get("amount"), "Payment", above_zero=True)
        method, tendered = method_of(p.get("method")), None
        if method == "cash" and p.get("tendered") not in (None, ""):
            tendered = number(p["tendered"], "Cash handed over")
            if tendered < amount:
                fail("The cash handed over is less than the amount due.")
        result.append({"method": method, "amount": amount, "tendered": tendered,
                       "reference": text(p.get("reference"), 60, "Reference")})
    return result


def refund(user, method, amount, **target):
    """Money going back to a customer. Cash leaves the person's own drawer."""
    if amount > 0:
        Payment.objects.create(shift=need_shift(user), method=method, amount=-amount, reference="Refund", **target)


@transaction.atomic
def open_shift(user, opening_cash):
    if open_shift_of(user):
        raise Conflict("You already have an open shift.")
    return Shift.objects.create(user=user, opening_cash=number(opening_cash, "Opening cash"))


@transaction.atomic
def move_cash(user, direction, amount, note):
    shift = need_shift(user)
    amount = number(amount, "Amount", above_zero=True)
    if direction not in ("in", "out"):
        fail("Choose cash in or cash out.")
    if direction == "out" and amount > shift.cash_now():
        fail("There is not that much cash in the drawer.")
    return CashMove.objects.create(shift=shift, amount=amount if direction == "in" else -amount,
                                   note=text(note, 200, "Reason", required=True))


@transaction.atomic
def close_shift(user, counted, note):
    shift = need_shift(user)
    shift.counted_cash = number(counted, "Counted cash")
    shift.expected_cash = shift.cash_now()
    shift.note = text(note, 200, "Note")
    shift.closed_at = timezone.now()
    shift.save()
    return shift


# --- Stock -----------------------------------------------------------------

def shift_stock(product, change, kind, user, order=None, note="", force=False):
    """product must have been read with select_for_update."""
    if change == 0:
        return
    if change < 0 and product.stock + change < 0 and not force and not Business.load().sell_below_zero:
        fail(f"Not enough {product.name}: {show_qty(product, max(product.stock, ZERO))} left.")
    product.stock += change
    product.save(update_fields=["stock"])
    StockMove.objects.create(product=product, kind=kind, change=change, balance=product.stock,
                             user=user, order=order, note=note)


def set_opening_stock(user, product, qty):
    """What is on the shelf when a product is first added."""
    if qty and product.track_stock:
        shift_stock(product, qty, "count", user, note="Opening stock")


@transaction.atomic
def adjust_stock(user, product_id, kind, qty, note, cost=None):
    product = Product.objects.select_for_update().filter(pk=ident(product_id)).first()
    if not product:
        fail("That product no longer exists.")
    if not product.track_stock:
        fail(f"Stock is not tracked for {product.name}. Turn it on in Products first.")
    qty = number(qty, "Quantity", MICRO, above_zero=kind != "count")
    note = text(note, 200, "Note", required=kind == "waste")
    if kind == "receive":
        if cost not in (None, ""):
            product.cost = number(cost, "Cost")
            product.save(update_fields=["cost"])
        shift_stock(product, qty, kind, user, note=note)
    elif kind == "waste":
        if qty > product.stock:
            fail(f"Only {show_qty(product, max(product.stock, ZERO))} of {product.name} in stock.")
        shift_stock(product, -qty, kind, user, note=note)
    elif kind == "count":
        shift_stock(product, qty - product.stock, kind, user, note=note, force=True)
    else:
        fail("Choose receive, write off or count.")
    return product


# --- Bills -----------------------------------------------------------------

def price_order(order, items):
    """Works out totals. Prices include tax, and a discount is shared across lines."""
    for item in items:
        item.amount = cents(item.qty * item.price)
    order.subtotal = sum((i.amount for i in items), ZERO)
    if order.discount > order.subtotal:
        fail("The discount is more than the bill.")
    order.total = order.subtotal - order.discount
    for item in items:
        item.net = cents(item.amount - (order.discount * item.amount / order.subtotal if order.subtotal else ZERO))
    if items:
        max(items, key=lambda i: i.net).net += order.total - sum(i.net for i in items)
    rate = Business.load().tax_rate
    order.tax = sum((cents(i.net * rate / (100 + rate)) for i in items if i.taxable), ZERO)


def visible_orders(user):
    if has(user, "view_all_sales"):
        return Order.objects.all()
    mine = Q(staff=user) | Q(closed_by=user)
    if has(user, "take_payment"):  # A cashier settles bills that waiters opened.
        mine |= Q(status="open")
    return Order.objects.filter(mine)


@transaction.atomic
def save_order(user, data, order_id=None):
    """Create or change a bill, then keep it open, take payment, or charge it to a room."""
    action = data.get("action", "hold")
    if action not in ("hold", "pay", "room"):
        fail("Unknown action.")
    if not any(has(user, r) for r in ("sell_restaurant", "sell_pub", "sell_butchery", "take_payment")):
        raise PermissionDenied("You do not have the right to sell.")

    if order_id is None:
        try:
            key = uuid.UUID(str(data.get("uuid")))
        except ValueError:
            fail("The bill has no identifier. Reload the till.")
        done = Order.objects.filter(uuid=key).first()
        if done:  # The till sent the same bill twice after a dropped connection.
            if done.staff_id != user.pk:
                raise Conflict("That bill belongs to someone else.")
            return done
        order, old = Order(uuid=key, staff=user), {}
    else:
        order = visible_orders(user).select_for_update().filter(pk=order_id).first()
        if not order:
            fail("That bill was not found.")
        if order.status != "open":
            raise Conflict("This bill is already closed.")
        if order.version != data.get("version"):
            raise Conflict("Someone else changed this bill. Open it again to see the latest.", code="stale")
        order.version += 1
        old = {i.pk: i for i in order.items.all()}

    raw = rows(data.get("items"), "Items")
    if not raw:
        fail("Add at least one item.")
    if len(raw) > 200:
        fail("A bill can have at most 200 lines.")
    ids = {ident(r.get("product")) for r in raw}
    if None in ids:
        fail("An item on the bill is not valid.")
    ids |= {i.product_id for i in old.values()}
    products = {p.pk: p for p in Product.objects.select_for_update().select_related("category")
                .filter(pk__in=ids).order_by("pk")}

    items, used = [], {}
    kept = set()
    for r in raw:
        product = products.get(r["product"])
        if not product:
            fail("A product on the bill no longer exists.")
        qty = number(r.get("qty"), "Quantity", MICRO, above_zero=True)
        if product.unit == "each" and qty != qty.to_integral_value():
            fail(f"{product.name} is sold in whole numbers.")
        line = old.get(ident(r.get("id")))
        if line and line.product_id == product.pk and line.pk not in kept:
            kept.add(line.pk)
        else:
            if not product.active:
                fail(f"{product.name} is not on sale.")
            dept = product.category.department
            need(user, f"sell_{dept}", f"sell from the {dept}")
            line = OrderItem(product=product, department=dept, name=product.name, unit=product.unit,
                             price=product.price, cost=product.cost, taxable=product.taxable)
        if line.pk and qty > line.qty:
            need(user, f"sell_{line.department}", f"sell from the {line.department}")
        line.new_qty, line.note = qty, text(r.get("note"), 120, "Note")
        used[product.pk] = used.get(product.pk, ZERO) + qty
        items.append(line)

    before = {}
    for i in old.values():
        before[i.product_id] = before.get(i.product_id, ZERO) + i.qty
    if any(used.get(pid, ZERO) < qty for pid, qty in before.items()):
        need(user, "void_sale", "remove items from a saved bill")

    discount = number(data.get("discount") or 0, "Discount")
    if discount != order.discount:
        need(user, "give_discount", "give discounts")
    order.discount = discount
    order.table = text(data.get("table"), 40, "Table")
    for i in items:
        i.qty = i.new_qty
    price_order(order, items)
    order.save()

    OrderItem.objects.filter(order=order).exclude(pk__in=kept).delete()
    for i in items:
        i.order = order
        i.save()
    for pid, product in products.items():
        change = before.get(pid, ZERO) - used.get(pid, ZERO)
        if product.track_stock:
            shift_stock(product, change, "sale" if change < 0 else "return", user, order)

    if action == "pay":
        shift, payments = need_shift(user), read_payments(data.get("payments"))
        if sum((p["amount"] for p in payments), ZERO) != order.total:
            raise Conflict(f"The bill comes to {order.total}. Prices may have changed, so check the bill and pay again.",
                           code="total")
        for p in payments:
            Payment.objects.create(order=order, shift=shift, **p)
        finish(order, "paid", user)
    elif action == "room":
        need(user, "take_payment", "charge bills to a room")
        stay = Stay.objects.select_for_update().filter(pk=ident(data.get("stay")), status="active").first()
        if not stay:
            fail("Choose a guest who is checked in.")
        order.stay = stay
        finish(order, "room", user)
    return order


def finish(order, status, user):
    order.status, order.closed_by, order.closed_at = status, user, timezone.now()
    order.save()


@transaction.atomic
def void_order(user, order_id, reason, restock):
    need(user, "void_sale", "void sales")
    order = visible_orders(user).select_for_update().filter(pk=order_id).first()
    if not order:
        fail("That bill was not found.")
    if order.status == "void":
        raise Conflict("This bill is already void.")
    if order.stay_id and (order.status == "paid" or order.stay.status != "active"):
        fail("The guest has checked out, so this bill can no longer be voided.")
    order.void_reason = text(reason, 200, "Reason", required=True)
    paid = {}
    for p in order.payments.all():
        paid[p.method] = paid.get(p.method, ZERO) + p.amount
    for method, amount in paid.items():
        refund(user, method, amount, order=order)
    if restock:
        for item in order.items.exclude(product=None):
            product = Product.objects.select_for_update().get(pk=item.product_id)
            if product.track_stock:
                shift_stock(product, item.qty, "return", user, order, "Bill voided")
    order.status, order.voided_by, order.voided_at = "void", user, timezone.now()
    order.save()
    return order


# --- Rooms -----------------------------------------------------------------

def check_free(room, arrive, depart, but=None):
    if depart <= arrive:
        fail("Departure must be after arrival.")
    if (depart - arrive).days > 366:
        fail("A stay can be at most a year.")
    clash = (Stay.objects.filter(room=room, status__in=("reserved", "active"), arrive__lt=depart, depart__gt=arrive)
             .exclude(pk=but).first())
    if clash:
        fail(f"Room {room.number} is taken by {clash.guest} from {clash.arrive:%d %b} to {clash.depart:%d %b}.")


def stay_bill(stay):
    """What the guest owes if they left today. Each started stay is at least one night."""
    until = timezone.localdate(stay.checked_out_at) if stay.checked_out_at else timezone.localdate()
    nights = max(1, (until - stay.arrive).days) if stay.status != "reserved" else (stay.depart - stay.arrive).days
    room = cents(nights * stay.rate)
    extras = sum((o.total for o in stay.orders.all() if o.status == "room"), ZERO)
    paid = sum((p.amount for p in stay.payments.all()), ZERO)
    return {"nights": nights, "room": room, "extras": extras, "paid": paid, "balance": room + extras - paid}


def lock_stay(user, stay_id, *statuses):
    need(user, "manage_rooms", "manage rooms")
    stay = Stay.objects.select_for_update().select_related("room").filter(pk=stay_id).first()
    if not stay:
        fail("That booking was not found.")
    if stay.status not in statuses:
        raise Conflict(f"This booking is already {stay.get_status_display().lower()}.")
    return stay


def pay_stay(user, stay, raw):
    payments = read_payments(raw)
    if payments:
        shift = need_shift(user)
        for p in payments:
            Payment.objects.create(stay=stay, shift=shift, **p)
    return sum((p["amount"] for p in payments), ZERO)


def start_stay(stay):
    room = stay.room
    other = room.stays.filter(status="active").first()
    if other:
        fail(f"{other.guest} has not checked out of room {room.number} yet.")
    if room.status != "ready":
        fail(f"Room {room.number} is not ready: {room.get_status_display().lower()}.")
    today = timezone.localdate()
    if stay.depart <= today:
        fail("The departure date has passed. Change the dates first.")
    check_free(room, today, stay.depart, stay.pk)
    stay.arrive, stay.status, stay.checked_in_at = today, "active", timezone.now()
    stay.save()


@transaction.atomic
def book(user, data):
    need(user, "manage_rooms", "manage rooms")
    room = Room.objects.select_for_update().filter(pk=ident(data.get("room"))).first()
    if not room:
        fail("Choose a room.")
    now = bool(data.get("check_in"))
    arrive = timezone.localdate() if now else day(data.get("arrive"), "Arrival")
    depart = day(data.get("depart"), "Departure")
    if arrive < timezone.localdate():
        fail("Arrival cannot be in the past.")
    check_free(room, arrive, depart)
    stay = Stay.objects.create(room=room, guest=text(data.get("guest"), 80, "Guest name", required=True),
                               phone=text(data.get("phone"), 40, "Phone"),
                               id_number=text(data.get("id_number"), 40, "ID number"),
                               arrive=arrive, depart=depart, rate=room.rate, created_by=user)
    if now:
        start_stay(stay)
    pay_stay(user, stay, data.get("payments"))
    return stay


@transaction.atomic
def stay_action(user, stay_id, action, data):
    if action == "check_in":
        stay = lock_stay(user, stay_id, "reserved")
        start_stay(stay)
    elif action == "pay":
        stay = lock_stay(user, stay_id, "reserved", "active")
        if not pay_stay(user, stay, data.get("payments")):
            fail("Enter the amount paid.")
    elif action == "dates":
        stay = lock_stay(user, stay_id, "reserved", "active")
        arrive = day(data.get("arrive"), "Arrival") if stay.status == "reserved" else stay.arrive
        depart = day(data.get("depart"), "Departure")
        if depart < timezone.localdate() or (stay.status == "reserved" and arrive < timezone.localdate()):
            fail("Dates cannot be in the past.")
        check_free(stay.room, arrive, depart, stay.pk)
        stay.arrive, stay.depart = arrive, depart
        stay.save()
    elif action == "cancel":
        stay = lock_stay(user, stay_id, "reserved")
        paid = stay_bill(stay)["paid"]
        if paid > 0:
            refund(user, method_of(data.get("refund_method")), paid, stay=stay)
        stay.status = "cancelled"
        stay.save()
    elif action == "check_out":
        stay = lock_stay(user, stay_id, "active")
        pay_stay(user, stay, data.get("payments"))
        bill = stay_bill(stay)
        if bill["balance"] < 0:
            refund(user, method_of(data.get("refund_method")), -bill["balance"], stay=stay)
        elif bill["balance"] > 0:
            raise Conflict(f"{bill['balance']} is still owed.", code="total")
        business, now = Business.load(), timezone.now()
        order = Order(staff=user, stay=stay, table=f"Room {stay.room.number}")
        item = OrderItem(department="rooms", name=f"Room {stay.room.number}, {stay.guest}"[:120], unit="night",
                         price=stay.rate, qty=Decimal(bill["nights"]), taxable=business.rooms_taxable)
        price_order(order, [item])
        finish(order, "paid", user)
        item.order = order
        item.save()
        stay.status, stay.checked_out_at = "done", now
        stay.save()
        stay.room.status = "cleaning"
        stay.room.save()
    else:
        fail("Unknown action.")
    return stay
