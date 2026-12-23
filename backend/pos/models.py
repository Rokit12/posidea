import uuid
import zoneinfo
from decimal import Decimal

from django.contrib.auth.models import Group, User
from django.core.exceptions import ValidationError
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.utils import timezone

ZERO = Decimal("0")

# Every right that can be given to a role or a person in the admin.
RIGHTS = [
    ("sell_restaurant", "Sell from the restaurant menu"),
    ("sell_pub", "Sell from the pub"),
    ("sell_butchery", "Sell from the butchery"),
    ("take_payment", "Take payments and open a cash shift"),
    ("give_discount", "Give discounts"),
    ("void_sale", "Void sales and remove items from saved bills"),
    ("view_all_sales", "See sales made by other staff"),
    ("manage_rooms", "Manage rooms, bookings and guests"),
    ("manage_stock", "Receive, count and write off stock"),
    ("manage_products", "Add products and change prices"),
    ("view_reports", "See reports and all cash shifts"),
    ("manage_settings", "Change business settings"),
    ("manage_staff", "Manage staff accounts and roles"),
]


def money(**kw):
    return models.DecimalField(max_digits=14, decimal_places=2, default=0, **kw)


def quantity(**kw):
    # Six places, so that "500 worth of beef" comes to exactly 500.
    return models.DecimalField(max_digits=18, decimal_places=6, default=0, **kw)


class Department(models.TextChoices):
    RESTAURANT = "restaurant", "Restaurant"
    PUB = "pub", "Pub"
    BUTCHERY = "butchery", "Butchery"
    ROOMS = "rooms", "Rooms"


def valid_timezone(value):
    if value not in zoneinfo.available_timezones():
        raise ValidationError("Use a name such as America/Detroit or Africa/Nairobi.")


class Business(models.Model):
    name = models.CharField(max_length=80, default="Restaurant & Pub")
    address = models.CharField(max_length=160, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    till_number = models.CharField(max_length=20, blank=True, default="3305783",
                                   help_text="Mobile money till number, printed on receipts. Leave empty to hide it.")
    currency = models.CharField(max_length=6, default="$", help_text="Shown before prices, such as $ or KSh")
    timezone = models.CharField("time zone", max_length=60, default="America/Detroit", validators=[valid_timezone],
                                help_text="Such as America/Detroit or Africa/Nairobi. Decides when each day starts in reports.")
    tax_name = models.CharField(max_length=20, default="Tax")
    tax_rate = models.DecimalField("tax rate %", max_digits=5, decimal_places=2, default=0,
                                   validators=[MinValueValidator(0), MaxValueValidator(100)],
                                   help_text="Prices already include this tax. Use 0 for none.")
    rooms_taxable = models.BooleanField("room charges are taxed", default=True)
    sell_below_zero = models.BooleanField("allow sales when stock has run out", default=False)
    receipt_footer = models.CharField(max_length=200, blank=True, default="Thank you, come again")

    class Meta:
        verbose_name = verbose_name_plural = "business settings"
        default_permissions = ()
        permissions = RIGHTS

    def __str__(self):
        return self.name

    def save(self, *a, **kw):
        self.pk = 1
        super().save(*a, **kw)

    @classmethod
    def load(cls):
        return cls.objects.filter(pk=1).first() or cls.objects.get_or_create(pk=1)[0]


class Staff(User):
    class Meta:
        proxy = True
        default_permissions = ()
        verbose_name = "staff member"
        verbose_name_plural = "staff"


class Role(Group):
    class Meta:
        proxy = True
        default_permissions = ()
        verbose_name = "role"
        verbose_name_plural = "roles and rights"


class Category(models.Model):
    name = models.CharField(max_length=60)
    department = models.CharField(max_length=12, choices=Department.choices[:3])
    position = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["department", "position", "name"]
        verbose_name_plural = "categories"
        default_permissions = ()
        constraints = [models.UniqueConstraint(fields=["department", "name"], name="category_once_per_department")]

    def __str__(self):
        return f"{self.get_department_display()}: {self.name}"


class Product(models.Model):
    class Unit(models.TextChoices):
        EACH = "each", "Each"
        KG = "kg", "Kilogram"

    name = models.CharField(max_length=80)
    category = models.ForeignKey(Category, on_delete=models.PROTECT, related_name="products")
    code = models.CharField("code or barcode", max_length=40, blank=True)
    unit = models.CharField(max_length=4, choices=Unit.choices, default=Unit.EACH)
    price = money(validators=[MinValueValidator(0)])
    cost = money(validators=[MinValueValidator(0)])
    taxable = models.BooleanField(default=True)
    track_stock = models.BooleanField(default=False)
    stock = quantity()
    low_stock = quantity(verbose_name="warn when stock falls to")
    active = models.BooleanField("on sale", default=True)

    class Meta:
        ordering = ["category", "name"]
        default_permissions = ()
        constraints = [models.UniqueConstraint(fields=["code"], condition=~models.Q(code=""), name="product_code_once")]

    def __str__(self):
        return self.name


class Room(models.Model):
    class Status(models.TextChoices):
        READY = "ready", "Ready"
        CLEANING = "cleaning", "Needs cleaning"
        CLOSED = "closed", "Out of use"

    number = models.CharField(max_length=20, unique=True)
    kind = models.CharField("type", max_length=40, default="Standard")
    rate = money(verbose_name="rate per night", validators=[MinValueValidator(0)])
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.READY)

    class Meta:
        ordering = ["number"]
        default_permissions = ()

    def __str__(self):
        return f"Room {self.number}"


class Stay(models.Model):
    class Status(models.TextChoices):
        RESERVED = "reserved", "Reserved"
        ACTIVE = "active", "Checked in"
        DONE = "done", "Checked out"
        CANCELLED = "cancelled", "Cancelled"

    room = models.ForeignKey(Room, on_delete=models.PROTECT, related_name="stays")
    guest = models.CharField(max_length=80)
    phone = models.CharField(max_length=40, blank=True)
    id_number = models.CharField("ID or passport", max_length=40, blank=True)
    arrive = models.DateField()
    depart = models.DateField()
    rate = money()
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.RESERVED)
    checked_in_at = models.DateTimeField(null=True, blank=True)
    checked_out_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["arrive", "id"]
        default_permissions = ()

    def __str__(self):
        return f"{self.guest}, room {self.room.number}"


class Shift(models.Model):
    user = models.ForeignKey(User, on_delete=models.PROTECT, related_name="shifts")
    opened_at = models.DateTimeField(default=timezone.now)
    closed_at = models.DateTimeField(null=True, blank=True)
    opening_cash = money()
    expected_cash = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    counted_cash = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    note = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["-opened_at"]
        default_permissions = ()
        constraints = [models.UniqueConstraint(fields=["user"], condition=models.Q(closed_at=None),
                                               name="one_open_shift_per_person")]

    def __str__(self):
        return f"{self.user} {self.opened_at:%d %b %Y}"

    def cash_now(self):
        paid = self.payments.filter(method="cash").aggregate(s=models.Sum("amount"))["s"] or ZERO
        moved = self.cash_moves.aggregate(s=models.Sum("amount"))["s"] or ZERO
        return self.opening_cash + paid + moved


class CashMove(models.Model):
    """Cash put into or taken out of the drawer for something other than a sale."""
    shift = models.ForeignKey(Shift, on_delete=models.PROTECT, related_name="cash_moves")
    amount = money()
    note = models.CharField(max_length=200)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        default_permissions = ()


class Order(models.Model):
    class Status(models.TextChoices):
        OPEN = "open", "Open"
        PAID = "paid", "Paid"
        ROOM = "room", "Charged to room"
        VOID = "void", "Void"

    uuid = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    status = models.CharField(max_length=6, choices=Status.choices, default=Status.OPEN)
    table = models.CharField("table or name", max_length=40, blank=True)
    staff = models.ForeignKey(User, on_delete=models.PROTECT, related_name="orders")
    closed_by = models.ForeignKey(User, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    stay = models.ForeignKey(Stay, on_delete=models.PROTECT, null=True, blank=True, related_name="orders")
    subtotal = money()
    discount = money()
    tax = money(verbose_name="tax included")
    total = money()
    version = models.PositiveIntegerField(default=1)
    created_at = models.DateTimeField(default=timezone.now)
    closed_at = models.DateTimeField(null=True, blank=True)
    void_reason = models.CharField(max_length=200, blank=True)
    voided_by = models.ForeignKey(User, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    voided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-id"]
        default_permissions = ()
        verbose_name = "sale"
        indexes = [models.Index(fields=["status", "closed_at"])]

    def __str__(self):
        return f"Bill {self.pk}"


class OrderItem(models.Model):
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="items")
    product = models.ForeignKey(Product, on_delete=models.PROTECT, null=True, related_name="+")
    department = models.CharField(max_length=12, choices=Department.choices)
    name = models.CharField(max_length=120)
    unit = models.CharField(max_length=5)
    price = money()
    cost = money()
    taxable = models.BooleanField(default=True)
    qty = quantity()
    note = models.CharField(max_length=120, blank=True)
    amount = money(help_text="Quantity times price")
    net = money(help_text="Amount after this line's share of the discount")

    class Meta:
        ordering = ["id"]
        default_permissions = ()

    def __str__(self):
        return self.name


class Payment(models.Model):
    class Method(models.TextChoices):
        CASH = "cash", "Cash"
        CARD = "card", "Card"
        MOBILE = "mobile", "Mobile money"

    order = models.ForeignKey(Order, on_delete=models.PROTECT, null=True, blank=True, related_name="payments")
    stay = models.ForeignKey(Stay, on_delete=models.PROTECT, null=True, blank=True, related_name="payments")
    shift = models.ForeignKey(Shift, on_delete=models.PROTECT, related_name="payments")
    method = models.CharField(max_length=6, choices=Method.choices)
    amount = money(help_text="Negative for a refund")
    tendered = models.DecimalField("cash handed over", max_digits=14, decimal_places=2, null=True, blank=True)
    reference = models.CharField(max_length=60, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["id"]
        default_permissions = ()

    def __str__(self):
        return f"{self.get_method_display()} {self.amount}"


class StockMove(models.Model):
    class Kind(models.TextChoices):
        SALE = "sale", "Sale"
        RETURN = "return", "Returned to stock"
        RECEIVE = "receive", "Received"
        WASTE = "waste", "Written off"
        COUNT = "count", "Stock count"

    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="moves")
    kind = models.CharField(max_length=8, choices=Kind.choices)
    change = quantity()
    balance = quantity()
    order = models.ForeignKey(Order, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    user = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    note = models.CharField(max_length=200, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-id"]
        default_permissions = ()
        verbose_name = "stock movement"
