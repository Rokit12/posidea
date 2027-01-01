from collections import defaultdict
from datetime import datetime, time, timedelta
from functools import wraps

from django.contrib.auth import authenticate, password_validation
from django.core.exceptions import ValidationError as FormError
from django.db import transaction
from django.db.models import Count, F, Q, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle

from . import services as s
from .auth import make_token
from .models import (RIGHTS, ZERO, Business, Category, Department, Order, OrderItem, Payment, Product, Room, Shift, Stay, StockMove)


def needs(*rights):
    """Lets a person in if they hold any one of these rights."""
    def wrap(view):
        @wraps(view)
        def inner(request, *a, **kw):
            if not any(s.has(request.user, r) for r in rights):
                raise PermissionDenied("You do not have the right to do this. Ask a manager.")
            return view(request, *a, **kw)
        return inner
    return wrap


def body(request):
    if not isinstance(request.data, dict):
        s.fail("The request was not understood.")
    return request.data


def person(user):
    return (user.get_full_name() or user.username) if user else ""


# --- What the till receives --------------------------------------------------

def shift_data(sh, full=False):
    data = {"id": sh.pk, "opened_at": sh.opened_at, "closed_at": sh.closed_at, "opening_cash": sh.opening_cash,
            "counted_cash": sh.counted_cash, "expected_cash": sh.expected_cash, "note": sh.note, "staff": person(sh.user)}
    if full:
        if not sh.closed_at:
            data["expected_cash"] = sh.cash_now()
        data["moves"] = [{"amount": m.amount, "note": m.note, "at": m.created_at} for m in sh.cash_moves.all()]
    return data


def session_data(user):
    b, sh = Business.load(), Shift.objects.filter(user=user, closed_at=None).first()
    return {
        "user": {"id": user.pk, "name": person(user), "username": user.username, "admin": user.is_staff},
        "rights": [code for code, _ in RIGHTS if s.has(user, code)],
        "shift": shift_data(sh) if sh else None,
        "today": timezone.localdate(),
        "business": {k: getattr(b, k) for k in ("name", "address", "phone", "till_number", "currency", "timezone", "tax_name",
                                               "tax_rate", "rooms_taxable", "receipt_footer")},
    }


def product_data(p, costs):
    data = {"id": p.pk, "name": p.name, "category": p.category_id, "code": p.code, "unit": p.unit, "price": p.price,
            "taxable": p.taxable, "track_stock": p.track_stock, "stock": p.stock, "low_stock": p.low_stock,
            "active": p.active}
    if costs:
        data["cost"] = p.cost
    return data


def payment_data(p):
    return {"method": p.method, "amount": p.amount, "tendered": p.tendered, "reference": p.reference, "at": p.created_at}


def order_data(o):
    return {"id": o.pk, "uuid": o.uuid, "status": o.status, "table": o.table, "version": o.version,
            "staff": person(o.staff), "closed_by": person(o.closed_by),
            "subtotal": o.subtotal, "discount": o.discount, "tax": o.tax, "total": o.total,
            "created_at": o.created_at, "closed_at": o.closed_at, "void_reason": o.void_reason,
            "stay": o.stay_id, "guest": str(o.stay) if o.stay else "",
            "items": [{"id": i.pk, "product": i.product_id, "name": i.name, "unit": i.unit, "price": i.price,
                       "qty": i.qty, "amount": i.amount, "note": i.note, "department": i.department}
                      for i in o.items.all()],
            "payments": [payment_data(p) for p in o.payments.all()]}


def order_query(q):
    return q.select_related("staff", "closed_by", "stay__room").prefetch_related("items", "payments")


def stay_data(st, full=False):
    data = {"id": st.pk, "room": st.room_id, "room_number": st.room.number, "guest": st.guest, "phone": st.phone,
            "id_number": st.id_number, "arrive": st.arrive, "depart": st.depart, "rate": st.rate, "status": st.status,
            "checked_out_at": st.checked_out_at, "bill": s.stay_bill(st)}
    if full:
        data["orders"] = [order_data(o) for o in order_query(st.orders.filter(status="room")).order_by("id")]
        data["payments"] = [payment_data(p) for p in st.payments.all()]
    return data


# --- Sign-in -----------------------------------------------------------------

@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def health(request):
    return Response({"ok": True, "app": "restaurant-pub-pos", "name": Business.load().name})


@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def public_menu(request):
    """What customers see on the website. Names and prices only: never costs or stock."""
    departments = {}
    products = (Product.objects.filter(active=True).select_related("category")
                .order_by("category__position", "category__name", "name"))
    for p in products:
        categories = departments.setdefault(p.category.department, {})
        categories.setdefault(p.category.name, []).append({"name": p.name, "price": p.price, "unit": p.unit})
    business = Business.load()
    response = Response({
        "currency": business.currency,
        "till_number": business.till_number,
        "departments": [{"id": code, "name": str(label), "categories": [{"name": n, "items": i} for n, i in departments[code].items()]}
                        for code, label in Department.choices if code in departments],
    })
    response["Cache-Control"] = "public, max-age=30"
    return response


@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def public_receipt(request, key):
    """The receipt behind the QR code. The bill's random number is the only way in.
    Leaves out guest names, notes and payment references."""
    o = get_object_or_404(order_query(Order.objects.exclude(status="open")), uuid=key)
    b = Business.load()
    response = Response({
        "order": {"id": o.pk, "status": o.status, "table": o.table, "staff": person(o.staff), "closed_at": o.closed_at or o.created_at,
                  "subtotal": o.subtotal, "discount": o.discount, "tax": o.tax, "total": o.total,
                  "items": [{"name": "Room" if i.department == "rooms" else i.name, "unit": i.unit, "price": i.price, "qty": i.qty,
                             "amount": i.amount} for i in o.items.all()],
                  "payments": [{"method": p.method, "amount": p.amount, "tendered": p.tendered, "reference": ""}
                               for p in o.payments.all() if p.amount > 0]},
        "business": {k: getattr(b, k) for k in ("name", "address", "phone", "currency", "timezone", "tax_name", "till_number",
                                               "receipt_footer")},
    })
    response["Cache-Control"] = "no-store"
    return response


class LoginThrottle(ScopedRateThrottle):
    def allow_request(self, request, view):
        view.throttle_scope = "login"
        return super().allow_request(request, view)


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([LoginThrottle])
def login(request):
    data = body(request)
    user = authenticate(request._request, username=str(data.get("username", "")), password=str(data.get("password", "")))
    if not user:
        s.fail("The username or password is wrong.")
    return Response({"token": make_token(user), "admin_url": request.build_absolute_uri("/admin/"), **session_data(user)})


@api_view(["GET"])
def me(request):
    return Response({"admin_url": request.build_absolute_uri("/admin/"), **session_data(request.user)})


@api_view(["POST"])
@throttle_classes([LoginThrottle])
def change_password(request):
    data, user = body(request), request.user
    if not user.check_password(str(data.get("current", ""))):
        s.fail("Your current password is wrong.")
    new = str(data.get("new", ""))
    try:
        password_validation.validate_password(new, user)
    except FormError as e:
        s.fail(" ".join(e.messages))
    user.set_password(new)
    user.save()
    return Response({"token": make_token(user)})


# --- Products and stock --------------------------------------------------------

def sees_costs(user):
    return any(s.has(user, r) for r in ("manage_products", "manage_stock", "view_reports"))


@api_view(["GET"])
def catalog(request):
    products = Product.objects.all()
    if not sees_costs(request.user):
        products = products.filter(active=True)
    costs = sees_costs(request.user)
    return Response({
        "categories": list(Category.objects.values("id", "name", "department", "position")),
        "products": [product_data(p, costs) for p in products],
    })


def clean_save(obj):
    try:
        obj.full_clean()
    except FormError as e:
        s.fail(" ".join(e.messages))
    obj.save()


@api_view(["POST", "PATCH"])
@needs("manage_products")
def category_save(request, pk=None):
    data = body(request)
    cat = get_object_or_404(Category, pk=pk) if pk else Category()
    cat.name = s.text(data.get("name", cat.name), 60, "Name", required=True)
    if not pk:
        cat.department = data.get("department")
    clean_save(cat)
    return Response({"id": cat.pk})


@api_view(["POST", "PATCH"])
@needs("manage_products")
@transaction.atomic
def product_save(request, pk=None):
    data = body(request)
    p = get_object_or_404(Product, pk=pk) if pk else Product()
    if "name" in data or not pk:
        p.name = s.text(data.get("name"), 80, "Name", required=True)
    if "category" in data or not pk:
        p.category = Category.objects.filter(pk=s.ident(data.get("category"))).first() or s.fail("Choose a category.")
    if "code" in data:
        p.code = s.text(data["code"], 40, "Code")
    if "unit" in data and data["unit"] != p.unit:
        if pk and (p.stock or OrderItem.objects.filter(product=p).exists()):
            s.fail("This product has already been sold or stocked, so its unit cannot change. Add a new product instead.")
        p.unit = data["unit"]
    for field, label in (("price", "Price"), ("cost", "Cost")):
        if field in data or (field == "price" and not pk):
            setattr(p, field, s.number(data.get(field) or 0, label))
    if "low_stock" in data:
        p.low_stock = s.number(data["low_stock"] or 0, "Low stock level", s.MICRO)
    for field in ("taxable", "track_stock", "active"):
        if field in data:
            setattr(p, field, data[field] is True)
    try:
        p.full_clean()
    except FormError as e:
        s.fail("Another product already uses that code." if "code" in str(e) else " ".join(e.messages))
    # Never write stock here: a sale may have changed it since this record was read.
    if pk:
        p.save(update_fields=["name", "category", "code", "unit", "price", "cost", "low_stock", "taxable",
                              "track_stock", "active"])
    else:
        p.save()
        s.set_opening_stock(request.user, p, s.number(data.get("opening_stock") or 0, "Stock now", s.MICRO))
    return Response(product_data(p, True))


@api_view(["GET", "POST"])
@needs("manage_stock")
def stock(request):
    if request.method == "POST":
        d = body(request)
        p = s.adjust_stock(request.user, d.get("product"), d.get("kind"), d.get("qty"), d.get("note"), d.get("cost"))
        return Response(product_data(p, True))
    moves = StockMove.objects.select_related("product", "user")
    if request.GET.get("product", "").isdigit():
        moves = moves.filter(product_id=request.GET["product"])
    return Response([{"id": m.pk, "product": m.product.name, "unit": m.product.unit, "kind": m.get_kind_display(),
                      "change": m.change, "balance": m.balance, "staff": person(m.user), "note": m.note,
                      "order": m.order_id, "at": m.created_at} for m in moves[:200]])


# --- Bills ---------------------------------------------------------------------

@api_view(["GET", "POST"])
def orders(request):
    if request.method == "POST":
        o = s.save_order(request.user, body(request))
        return Response(order_data(order_query(Order.objects).get(pk=o.pk)))
    q = order_query(s.visible_orders(request.user))
    status = request.GET.get("status")
    if status == "open":
        q = q.filter(status="open")
    else:
        start, end = period(request)
        q = q.exclude(status="open").filter(Q(closed_at__range=(start, end)) | Q(closed_at=None, created_at__range=(start, end)))
    if request.GET.get("id", "").isdigit():
        q = order_query(s.visible_orders(request.user)).filter(pk=request.GET["id"])
    return Response([order_data(o) for o in q[:500]])


@api_view(["PUT"])
def order_detail(request, pk):
    s.save_order(request.user, body(request), pk)
    return Response(order_data(order_query(Order.objects).get(pk=pk)))


@api_view(["POST"])
def order_void(request, pk):
    d = body(request)
    s.void_order(request.user, pk, d.get("reason"), d.get("restock") is True)
    return Response(order_data(order_query(Order.objects).get(pk=pk)))


# --- Shifts --------------------------------------------------------------------

@api_view(["GET"])
@needs("take_payment", "view_reports")
def shift(request):
    everyone = s.has(request.user, "view_reports")
    q = Shift.objects.select_related("user").prefetch_related("cash_moves")
    if not everyone:
        q = q.filter(user=request.user)
    # A cashier counts the drawer before seeing what it should hold.
    return Response([shift_data(sh, full=everyone) for sh in q[:60]])


@api_view(["POST"])
def shift_action(request, action):
    d = body(request)
    if action == "open":
        s.need(request.user, "take_payment", "open a shift")
        return Response(shift_data(s.open_shift(request.user, d.get("opening_cash") or 0)))
    if action == "cash":
        s.move_cash(request.user, d.get("direction"), d.get("amount"), d.get("note"))
        return Response({"ok": True})
    if action == "close":
        return Response(shift_data(s.close_shift(request.user, d.get("counted"), d.get("note"))))
    s.fail("Unknown action.")


# --- Rooms ---------------------------------------------------------------------

STAY_BITS = ("orders", "payments")


@api_view(["GET"])
@needs("take_payment", "manage_rooms")
def guests(request):
    """Guests who are checked in, so a bill can be charged to their room."""
    return Response([{"id": st.pk, "room": st.room.number, "guest": st.guest}
                     for st in Stay.objects.filter(status="active").select_related("room").order_by("room__number")])


@api_view(["GET", "POST"])
@needs("manage_rooms")
def rooms(request):
    if request.method == "POST":
        return room_write(request, Room())
    q = Stay.objects.select_related("room").prefetch_related(*STAY_BITS)
    past = q.filter(status="done").order_by("-checked_out_at")[:30]
    return Response({
        "today": timezone.localdate(),
        "rooms": list(Room.objects.values("id", "number", "kind", "rate", "status")),
        "stays": [stay_data(st) for st in q.filter(status__in=("active", "reserved"))],
        "past": [stay_data(st) for st in past],
    })


def room_write(request, room):
    d = body(request)
    if set(d) - {"status"}:
        s.need(request.user, "manage_products", "add rooms or change room rates")
        room.number = s.text(d.get("number", room.number), 20, "Room number", required=True)
        room.kind = s.text(d.get("kind", room.kind), 40, "Room type", required=True)
        room.rate = s.number(d.get("rate", room.rate), "Rate")
    if "status" in d:
        room.status = d["status"]
    clean_save(room)
    return Response({"id": room.pk})


@api_view(["PATCH"])
@needs("manage_rooms")
def room_save(request, pk):
    return room_write(request, get_object_or_404(Room, pk=pk))


def one_stay(pk):
    return get_object_or_404(Stay.objects.select_related("room").prefetch_related(*STAY_BITS), pk=pk)


@api_view(["POST"])
@needs("manage_rooms")
def stay_new(request):
    return Response(stay_data(one_stay(s.book(request.user, body(request)).pk), True))


@api_view(["GET"])
@needs("manage_rooms")
def stay_detail(request, pk):
    return Response(stay_data(one_stay(pk), True))


@api_view(["POST"])
@needs("manage_rooms")
def stay_act(request, pk, action):
    s.stay_action(request.user, pk, action, body(request))
    return Response(stay_data(one_stay(pk), True))


# --- Reports -------------------------------------------------------------------

def period(request):
    today = timezone.localdate()
    first = s.day(request.GET.get("from") or today, "From date")
    last = s.day(request.GET.get("to") or first, "To date")
    if last < first:
        s.fail("The end date is before the start date.")
    if (last - first).days > 400:
        s.fail("Choose a period of about a year or less.")
    tz = timezone.get_current_timezone()
    return (datetime.combine(first, time.min, tz),
            datetime.combine(last + timedelta(days=1), time.min, tz) - timedelta(microseconds=1))


@api_view(["GET"])
@needs("view_reports")
def reports(request):
    span = period(request)
    sold = Order.objects.filter(status__in=("paid", "room"), closed_at__range=span)
    lines = OrderItem.objects.filter(order__in=sold)
    totals = sold.aggregate(sales=Sum("total"), discount=Sum("discount"), tax=Sum("tax"), bills=Count("id"))
    totals = {k: v or 0 for k, v in totals.items()}

    departments, products, cost = defaultdict(lambda: ZERO), {}, ZERO
    for i in lines.values("department", "name", "unit", "qty", "net", "cost"):
        departments[i["department"]] += i["net"]
        line_cost = i["qty"] * i["cost"]
        cost += line_cost
        if i["department"] != "rooms":
            row = products.setdefault((i["name"], i["unit"], i["department"]), [ZERO, ZERO, ZERO])
            row[0] += i["qty"]
            row[1] += i["net"]
            row[2] += line_cost
    totals["cost"] = s.cents(cost)
    totals["profit"] = s.cents(totals["sales"] - totals["tax"] - cost)

    days = defaultdict(lambda: ZERO)
    for closed_at, total in sold.values_list("closed_at", "total"):
        days[timezone.localdate(closed_at)] += total
    d, last, by_day = timezone.localdate(span[0]), timezone.localdate(span[1]), []
    while d <= last:
        by_day.append({"day": d, "total": days[d]})
        d += timedelta(days=1)

    people = sold.values("staff__username", "staff__first_name", "staff__last_name").annotate(total=Sum("total"), bills=Count("id"))
    voids = Order.objects.filter(status="void", voided_at__range=span).select_related("voided_by")
    stocked = Product.objects.filter(track_stock=True)
    return Response({
        "totals": totals,
        "departments": [{"name": k, "total": v} for k, v in sorted(departments.items(), key=lambda x: -x[1])],
        "methods": list(Payment.objects.filter(created_at__range=span).values("method").annotate(total=Sum("amount")).order_by("-total")),
        "products": [{"name": k[0], "unit": k[1], "department": k[2], "qty": v[0], "total": v[1], "cost": s.cents(v[2])}
                     for k, v in sorted(products.items(), key=lambda x: -x[1][1])],
        "days": by_day,
        "staff": [{"name": f"{r['staff__first_name']} {r['staff__last_name']}".strip() or r["staff__username"],
                   "total": r["total"], "bills": r["bills"]} for r in people.order_by("-total")],
        "voids": [{"id": o.pk, "total": o.total, "reason": o.void_reason, "by": person(o.voided_by), "at": o.voided_at} for o in voids],
        "stock_value": s.cents(sum((p.stock * p.cost for p in stocked if p.stock > 0), ZERO)),
        "low_stock": [{"name": p.name, "unit": p.unit, "stock": p.stock} for p in stocked.filter(active=True, stock__lte=F("low_stock"))],
    })
