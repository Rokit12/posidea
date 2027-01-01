import uuid
from datetime import timedelta
from decimal import Decimal as D
from zoneinfo import ZoneInfo

from django.contrib.auth.models import Group, Permission, User
from django.core.cache import cache
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .models import Business, Order, Product, Room, Shift, Stay, StockMove

PW = "till-Pass-9821"


class Base(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("setup_pos", "--demo", verbosity=0, stdout=open("/dev/null", "w"))
        cls.owner = User.objects.create_superuser("owner", password=PW)
        for role in ("Manager", "Cashier", "Waiter", "Bartender", "Butcher", "Receptionist", "Storekeeper"):
            u = User.objects.create_user(role.lower(), password=PW, is_staff=role == "Manager")
            u.groups.add(Group.objects.get(name=role))
        # Fixed prices, so changing the sample menu never breaks these tests.
        for name, price in (("Beef boneless", "12.90"), ("Beef burger", "9.50"), ("Soda, 500 ml", "2.50"), ("Lager, 500 ml bottle", "3.50")):
            Product.objects.filter(name=name).update(price=price)
        Room.objects.filter(number="103").update(rate=65)
        cls.beef = Product.objects.get(name="Beef boneless")   # 12.90 a kilo, 28 kg, untaxed
        cls.burger = Product.objects.get(name="Beef burger")   # 9.50, taxed, not tracked
        cls.soda = Product.objects.get(name="Soda, 500 ml")    # 2.50, 48 in stock

    def setUp(self):
        cache.clear()

    def api(self, name):
        c = APIClient()
        r = c.post("/api/login/", {"username": name, "password": PW}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        c.credentials(HTTP_AUTHORIZATION="Bearer " + r.data["token"])
        return c

    def post(self, c, url, data=None, code=200, method="post"):
        r = getattr(c, method)(url, data or {}, format="json")
        self.assertEqual(r.status_code, code, r.data)
        return r.data

    def cashier(self, name="cashier"):
        c = self.api(name)
        self.post(c, "/api/shift/open/", {"opening_cash": 100})
        return c

    def bill(self, *items, action="hold", **kw):
        return {"uuid": str(uuid.uuid4()), "action": action,
                "items": [{"product": p.pk, "qty": q} for p, q in items], **kw}

    def cash(self, amount):
        return [{"method": "cash", "amount": amount}]


class SignInTests(Base):
    def test_wrong_password_and_missing_token(self):
        r = APIClient().post("/api/login/", {"username": "cashier", "password": "x"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(APIClient().get("/api/me/").status_code, 401)

    def test_token_dies_with_password_or_account(self):
        c = self.api("waiter")
        self.assertEqual(c.get("/api/me/").status_code, 200)
        User.objects.filter(username="waiter").update(is_active=False)
        self.assertEqual(c.get("/api/me/").status_code, 401)
        c = self.api("cashier")
        u = User.objects.get(username="cashier"); u.set_password("another-Pass-1"); u.save()
        self.assertEqual(c.get("/api/me/").status_code, 401)

    def test_login_is_rate_limited(self):
        c = APIClient()
        codes = [c.post("/api/login/", {"username": "a", "password": "b"}, format="json").status_code for _ in range(22)]
        self.assertEqual(codes[-1], 429)

    def test_own_password_change(self):
        c = self.api("waiter")
        self.post(c, "/api/password/", {"current": "nope", "new": "brand-New-77"}, 400)
        self.post(c, "/api/password/", {"current": PW, "new": "123"}, 400)
        self.post(c, "/api/password/", {"current": PW, "new": "brand-New-77"})

    def test_cors_only_for_listed_origin(self):
        c = APIClient()
        self.assertIn("access-control-allow-origin", c.get("/api/health/", HTTP_ORIGIN="http://localhost:8080").headers)
        self.assertNotIn("access-control-allow-origin", c.get("/api/health/", HTTP_ORIGIN="https://evil.example").headers)


class SaleTests(Base):
    def test_mixed_sale_tax_discount_stock(self):
        b = Business.load(); b.tax_rate = 16; b.save()
        c = self.cashier("manager")
        o = self.post(c, "/api/orders/", self.bill((self.beef, "0.75"), (self.burger, 2), action="pay", discount="2.00",
                                                   payments=[{"method": "cash", "amount": "20", "tendered": "50"},
                                                             {"method": "mobile", "amount": "6.68", "reference": "QX1"}]))
        self.assertEqual(D(o["subtotal"]), D("28.68"))  # 9.68 + 19.00
        self.assertEqual(D(o["total"]), D("26.68"))
        items = Order.objects.get(pk=o["id"]).items.all()
        self.assertEqual(sum(i.net for i in items), D("26.68"))
        burger = next(i for i in items if i.name == "Beef burger")
        self.assertEqual(D(o["tax"]), (burger.net * 16 / 116).quantize(D("0.01")))
        self.beef.refresh_from_db()
        self.assertEqual(self.beef.stock, D("27.25"))

    def test_sale_by_amount_is_exact(self):
        c = self.cashier()
        o = self.post(c, "/api/orders/", self.bill((self.beef, "0.387597"), action="pay", payments=self.cash("5.00")))
        self.assertEqual(D(o["total"]), D("5.00"))

    def test_resend_does_not_charge_twice(self):
        c, bill = self.cashier(), self.bill((self.soda, 1), action="pay", payments=self.cash("2.50"))
        a, b = self.post(c, "/api/orders/", bill), self.post(c, "/api/orders/", bill)
        self.assertEqual(a["id"], b["id"])
        self.soda.refresh_from_db()
        self.assertEqual(self.soda.stock, 47)

    def test_bad_input(self):
        c = self.cashier()
        for q in (-1, 0, "abc", "NaN", "Infinity", 1.5, None):
            self.post(c, "/api/orders/", self.bill((self.soda, q)), 400)
        self.post(c, "/api/orders/", self.bill(), 400)
        self.post(c, "/api/orders/", self.bill((self.soda, 1), action="pay", payments=self.cash("1.00")), 409)
        self.post(c, "/api/orders/", self.bill((self.soda, 1), action="pay", payments=[]), 409)
        self.assertEqual(Order.objects.count(), 0)
        self.soda.refresh_from_db()
        self.assertEqual(self.soda.stock, 48)

    def test_cannot_oversell(self):
        c = self.cashier()
        self.post(c, "/api/orders/", self.bill((self.soda, 49)), 400)
        b = Business.load(); b.sell_below_zero = True; b.save()
        self.post(c, "/api/orders/", self.bill((self.soda, 49)))

    def test_payment_needs_shift(self):
        c = self.api("cashier")
        r = self.post(c, "/api/orders/", self.bill((self.soda, 1), action="pay", payments=self.cash("2.50")), 409)
        self.assertIn("shift", r["detail"])

    def test_department_and_discount_rights(self):
        w = self.api("waiter")
        self.post(w, "/api/orders/", self.bill((self.beef, 1)), 403)
        self.post(w, "/api/orders/", self.bill((self.soda, 1), discount=1), 403)
        self.post(w, "/api/orders/", self.bill((self.soda, 1), action="pay", payments=self.cash("2.50")), 403)
        self.post(self.api("butcher"), "/api/orders/", self.bill((self.soda, 1)), 403)
        self.post(self.api("storekeeper"), "/api/orders/", self.bill((self.soda, 1)), 403)

    def test_pub_has_its_own_right_and_till_number_reaches_the_till(self):
        lager = Product.objects.get(name="Lager, 500 ml bottle")
        b = self.cashier("bartender")
        self.assertEqual(self.post(b, "/api/orders/", self.bill((lager, 2), action="pay", payments=self.cash("7.00")))["status"], "paid")
        self.post(b, "/api/orders/", self.bill((self.burger, 1)), 403)
        self.post(self.api("butcher"), "/api/orders/", self.bill((lager, 1)), 403)
        self.assertEqual(b.get("/api/me/").data["business"]["till_number"], "3305783")

    def test_waiter_opens_cashier_settles(self):
        w, c = self.api("waiter"), self.cashier()
        o = self.post(w, "/api/orders/", self.bill((self.soda, 2), table="T4"))
        line = o["items"][0]
        self.soda.refresh_from_db(); self.assertEqual(self.soda.stock, 46)
        # Price goes up afterwards: the saved line keeps the price the guest was told.
        Product.objects.filter(pk=self.soda.pk).update(price=9)
        more = {"version": 1, "table": "T4", "action": "hold",
                "items": [{"id": line["id"], "product": self.soda.pk, "qty": 3}, {"product": self.burger.pk, "qty": 1, "note": "no onion"}]}
        o = self.post(w, f"/api/orders/{o['id']}/", more, method="put")
        self.assertEqual(D(o["total"]), D("17.00"))
        self.post(w, f"/api/orders/{o['id']}/", more, 409, "put")  # stale copy
        fewer = {"version": 2, "action": "hold", "items": [{"id": line["id"], "product": self.soda.pk, "qty": 1}]}
        self.post(w, f"/api/orders/{o['id']}/", fewer, 403, "put")  # removing served items needs a right
        self.assertEqual(len(c.get("/api/orders/?status=open").data), 1)
        pay = {"version": 2, "action": "pay", "table": "T4", "payments": self.cash("17.00"),
               "items": [{"id": i["id"], "product": i["product"], "qty": i["qty"]} for i in o["items"]]}
        o = self.post(c, f"/api/orders/{o['id']}/", pay, method="put")
        self.assertEqual(o["status"], "paid")
        self.soda.refresh_from_db(); self.assertEqual(self.soda.stock, 45)
        self.post(c, f"/api/orders/{o['id']}/", {**pay, "version": 3}, 409, "put")

    def test_staff_see_only_their_own_sales(self):
        self.post(self.cashier(), "/api/orders/", self.bill((self.soda, 1), action="pay", payments=self.cash("2.50")))
        self.assertEqual(len(self.api("waiter").get("/api/orders/").data), 0)
        self.assertEqual(len(self.api("manager").get("/api/orders/").data), 1)
        self.assertEqual(len(self.api("cashier").get("/api/orders/").data), 1)

    def test_void_refunds_and_restocks(self):
        c = self.cashier()
        o = self.post(c, "/api/orders/", self.bill((self.soda, 4), action="pay", payments=self.cash("10.00")))
        self.post(c, f"/api/orders/{o['id']}/void/", {"reason": "x"}, 403)
        m = self.cashier("manager")
        self.post(m, f"/api/orders/{o['id']}/void/", {"reason": ""}, 400)
        self.post(m, f"/api/orders/{o['id']}/void/", {"reason": "Wrong item", "restock": True})
        self.post(m, f"/api/orders/{o['id']}/void/", {"reason": "again", "restock": True}, 409)
        self.soda.refresh_from_db(); self.assertEqual(self.soda.stock, 48)
        self.assertEqual(Shift.objects.get(user__username="manager").cash_now(), 90)
        self.assertEqual(self.api("manager").get("/api/reports/").data["totals"]["sales"], 0)


class ShiftTests(Base):
    def test_drawer_adds_up(self):
        c = self.cashier()
        self.post(c, "/api/shift/open/", {}, 409)
        self.post(c, "/api/orders/", self.bill((self.soda, 4), action="pay", payments=self.cash("10.00")))
        self.post(c, "/api/orders/", self.bill((self.soda, 2), action="pay", payments=[{"method": "card", "amount": 5}]))
        self.post(c, "/api/shift/cash/", {"direction": "out", "amount": 30, "note": "Charcoal"})
        self.post(c, "/api/shift/cash/", {"direction": "out", "amount": 3000, "note": "Too much"}, 400)
        self.assertIsNone(c.get("/api/shift/").data[0]["expected_cash"])  # blind count
        s = self.post(c, "/api/shift/close/", {"counted": 79})
        self.assertEqual((s["expected_cash"], s["counted_cash"]), (D("80.00"), D("79.00")))


class StockTests(Base):
    def test_receive_waste_count(self):
        c, url, pk = self.api("storekeeper"), "/api/stock/", self.beef.pk
        self.assertEqual(self.post(c, url, {"product": pk, "kind": "receive", "qty": 10, "cost": 9.5})["stock"], 38)
        self.post(c, url, {"product": pk, "kind": "waste", "qty": 1}, 400)
        self.assertEqual(self.post(c, url, {"product": pk, "kind": "waste", "qty": 1.5, "note": "Trim"})["stock"], D("36.5"))
        self.assertEqual(self.post(c, url, {"product": pk, "kind": "count", "qty": 36})["stock"], 36)
        self.post(c, url, {"product": self.burger.pk, "kind": "receive", "qty": 1}, 400)
        self.assertEqual(StockMove.objects.count(), 3)
        self.post(self.api("cashier"), url, {"product": pk, "kind": "receive", "qty": 1}, 403)

    def test_receipt_by_qr(self):
        c, anyone = self.cashier("manager"), APIClient()
        bill = self.bill((self.soda, 2), action="pay", table="T1", payments=[{"method": "mobile", "amount": 5, "reference": "QWE123"}])
        o = self.post(c, "/api/orders/", bill)
        r = anyone.get(f"/api/receipt/{o['uuid']}/")
        self.assertEqual((r.status_code, r.data["order"]["total"], r.data["business"]["till_number"]), (200, 5, "3305783"))
        self.assertNotIn("QWE123", r.content.decode())
        self.assertEqual(anyone.get(f"/api/receipt/{uuid.uuid4()}/").status_code, 404)
        waiting = self.post(c, "/api/orders/", self.bill((self.soda, 1)))
        self.assertEqual(anyone.get(f"/api/receipt/{waiting['uuid']}/").status_code, 404)  # not paid yet
        self.post(c, f"/api/orders/{o['id']}/void/", {"reason": "Wrong", "restock": True})
        self.assertEqual(anyone.get(f"/api/receipt/{o['uuid']}/").data["order"]["status"], "void")

    def test_public_menu(self):
        anyone = APIClient()
        r = anyone.get("/api/menu/", HTTP_ORIGIN="http://localhost:8080")
        self.assertEqual(r.status_code, 200)
        self.assertIn("access-control-allow-origin", r.headers)
        self.assertEqual(r.data["till_number"], "3305783")
        self.assertEqual([d["id"] for d in r.data["departments"]], ["restaurant", "pub", "butchery"])
        items = {i["name"]: i for d in r.data["departments"] for c in d["categories"] for i in c["items"]}
        self.assertEqual(set(items["Beef burger"]), {"name", "price", "unit"})  # no cost, no stock
        m = self.api("manager")
        self.post(m, f"/api/products/{self.burger.pk}/", {"price": 480}, method="patch")
        self.post(m, f"/api/products/{self.soda.pk}/", {"active": False}, method="patch")
        now = {i["name"]: i["price"] for d in anyone.get("/api/menu/").data["departments"] for c in d["categories"] for i in c["items"]}
        self.assertEqual(now["Beef burger"], 480)
        self.assertNotIn("Soda, 500 ml", now)

    def test_opening_stock_from_the_till(self):
        m, new = self.api("manager"), {"name": "Ribs", "category": self.beef.category_id, "unit": "kg", "price": 850}
        p = self.post(m, "/api/products/", {**new, "track_stock": True, "opening_stock": "8.5"})
        self.assertEqual(p["stock"], D("8.5"))
        self.post(m, "/api/products/", {**new, "track_stock": True, "opening_stock": "-1"}, 400)
        self.assertEqual(self.post(m, "/api/products/", {**new, "opening_stock": "8"})["stock"], 0)
        self.assertEqual(self.post(m, f"/api/products/{p['id']}/", {"price": "900"}, method="patch")["price"], 900)

    def test_products(self):
        m = self.api("manager")
        p = self.post(m, "/api/products/", {"name": "Oxtail", "category": self.beef.category_id, "unit": "kg", "price": 13, "code": "77"})
        self.post(m, "/api/products/", {"name": "Dup", "category": self.beef.category_id, "code": "77", "price": 1}, 400)
        self.post(m, f"/api/products/{p['id']}/", {"price": -1}, 400, "patch")
        self.post(m, f"/api/products/{p['id']}/", {"active": False}, method="patch")
        self.post(self.api("cashier"), f"/api/products/{p['id']}/", {"price": 1}, 403, "patch")
        cat = self.api("cashier").get("/api/catalog/").data["products"]
        self.assertNotIn("Oxtail", [x["name"] for x in cat])
        self.assertNotIn("cost", cat[0])


class RoomTests(Base):
    def setUp(self):
        super().setUp()
        # The business day, as the server sees it: Nairobi can already be a day ahead of UTC.
        self.today, self.room = timezone.localdate(timezone=ZoneInfo(Business.load().timezone)), Room.objects.get(number="103")  # 65 a night
        self.c = self.api("manager")
        self.post(self.c, "/api/shift/open/", {"opening_cash": 500})

    def book(self, start, end, code=200, **kw):
        return self.post(self.c, "/api/stays/", {"room": self.room.pk, "guest": "Ann Otieno", "arrive": str(self.today + timedelta(start)),
                                                 "depart": str(self.today + timedelta(end)), **kw}, code)

    def test_full_stay_with_room_charge(self):
        st = self.book(0, 2, check_in=True, payments=self.cash(50))
        o = self.post(self.c, "/api/orders/", self.bill((self.burger, 2), action="room", stay=st["id"]))
        self.assertEqual(o["status"], "room")
        Stay.objects.filter(pk=st["id"]).update(arrive=self.today - timedelta(2))
        bill = self.c.get(f"/api/stays/{st['id']}/").data["bill"]
        self.assertEqual((bill["nights"], bill["balance"]), (2, D("99.00")))  # 130 + 19 - 50
        url = f"/api/stays/{st['id']}/check_out/"
        self.post(self.c, url, {}, 409)
        self.post(self.c, url, {"payments": self.cash("99.00")})
        self.room.refresh_from_db(); self.assertEqual(self.room.status, "cleaning")
        r = self.c.get("/api/reports/").data
        self.assertEqual(r["totals"]["sales"], D("149.00"))
        self.assertEqual(sum(m["total"] for m in r["methods"]), D("149.00"))
        self.post(self.c, url, {}, 409)
        self.post(self.c, f"/api/orders/{o['id']}/void/", {"reason": "late"}, 400)
        self.book(0, 1, 400, check_in=True)  # room still needs cleaning

    def test_no_double_booking(self):
        self.book(3, 6)
        self.book(5, 7, 400)
        self.book(1, 4, 400)
        self.book(6, 8)
        self.book(1, 3)
        self.book(4, 4, 400)
        self.book(-1, 1, 400)

    def test_cancel_refunds_deposit(self):
        st = self.book(3, 6, payments=self.cash(40))
        self.post(self.c, f"/api/stays/{st['id']}/cancel/", {}, 400)
        self.post(self.c, f"/api/stays/{st['id']}/cancel/", {"refund_method": "cash"})
        self.assertEqual(Shift.objects.get(closed_at=None).cash_now(), 500)
        self.book(3, 6)

    def test_overpaid_guest_is_refunded(self):
        st = self.book(0, 3, check_in=True, payments=self.cash(195))
        self.post(self.c, f"/api/stays/{st['id']}/check_out/", {"refund_method": "cash"})  # left after one night
        self.assertEqual(Shift.objects.get(closed_at=None).cash_now(), 565)

    def test_rights(self):
        self.assertEqual(self.api("waiter").get("/api/rooms/").status_code, 403)
        r = self.api("receptionist")
        self.assertEqual(r.get("/api/rooms/").status_code, 200)
        self.post(r, f"/api/rooms/{self.room.pk}/", {"rate": 1}, 403, "patch")
        self.post(r, f"/api/rooms/{self.room.pk}/", {"status": "cleaning"}, method="patch")


class ReportTests(Base):
    def test_only_with_right_and_departments_add_up(self):
        self.assertEqual(self.api("cashier").get("/api/reports/").status_code, 403)
        c = self.cashier("manager")
        self.post(c, "/api/orders/", self.bill((self.beef, "1.333"), (self.burger, 1), (self.soda, 3), action="pay", discount="0.77",
                                               payments=self.cash("33.43")))
        r = c.get("/api/reports/").data
        self.assertEqual(sum(d["total"] for d in r["departments"]), r["totals"]["sales"])
        self.assertEqual(sum(d["total"] for d in r["days"]), D("33.43"))
        self.assertEqual(r["totals"]["discount"], D("0.77"))


class AdminTests(Base):
    def sign_in(self, name):
        self.assertTrue(self.client.login(username=name, password=PW))

    def test_every_page_opens_for_owner_and_manager(self):
        c = self.cashier("manager")
        self.post(c, "/api/orders/", self.bill((self.soda, 1), action="pay", payments=self.cash("2.50")))
        for who in ("owner", "manager"):
            self.sign_in(who)
            self.assertEqual(self.client.get("/admin/").status_code, 200)
            for m in ("staff", "role", "category", "product", "room", "order", "stay", "shift", "stockmove"):
                self.assertEqual(self.client.get(f"/admin/pos/{m}/").status_code, 200, m)
            for m, pk in (("staff", User.objects.get(username="waiter").pk), ("role", Group.objects.get(name="Waiter").pk),
                          ("business", 1), ("product", self.soda.pk), ("order", Order.objects.get().pk), ("shift", Shift.objects.get().pk)):
                self.assertEqual(self.client.get(f"/admin/pos/{m}/{pk}/change/").status_code, 200, m)
            for m in ("staff", "role", "category", "product", "room"):
                self.assertEqual(self.client.get(f"/admin/pos/{m}/add/").status_code, 200, m)

    def test_staff_without_admin_access_are_kept_out(self):
        self.client.login(username="cashier", password=PW)
        self.assertEqual(self.client.get("/admin/pos/staff/").status_code, 302)

    def test_create_person_with_role_and_change_rights(self):
        self.sign_in("owner")
        cashier = Group.objects.get(name="Cashier")
        r = self.client.post("/admin/pos/staff/add/", {"username": "mary", "password1": PW, "password2": PW, "usable_password": "true",
                                                       "groups": [cashier.pk]})
        self.assertEqual(r.status_code, 302, getattr(r, "context", None) and r.context["errors"])
        c = self.api("mary")
        self.assertIn("take_payment", c.get("/api/me/").data["rights"])
        only = Permission.objects.get(codename="sell_restaurant")
        self.client.post(f"/admin/pos/role/{cashier.pk}/change/", {"name": "Cashier", "permissions": [only.pk]})
        self.assertEqual(c.get("/api/me/").data["rights"], ["sell_restaurant"])  # takes effect at once

    def test_limited_manager_cannot_gain_rights(self):
        lead = User.objects.create_user("lead", password=PW, is_staff=True)
        lead.user_permissions.set(Permission.objects.filter(codename__in=["manage_staff", "sell_restaurant"]))
        self.sign_in("lead")
        waiter, manager = Group.objects.get(name="Waiter"), Group.objects.get(name="Manager")
        me = f"/admin/pos/staff/{lead.pk}/change/"
        base = {"username": "lead", "is_active": "on", "is_staff": "on"}
        self.client.post(me, {**base, "is_superuser": "on", "groups": [manager.pk]})
        self.client.post(me, {**base, "user_permissions": [Permission.objects.get(codename="void_sale").pk]})
        lead = User.objects.get(pk=lead.pk)
        self.assertFalse(lead.is_superuser or lead.has_perm("pos.void_sale") or lead.groups.exists())
        self.assertEqual(self.client.post(f"/admin/pos/staff/{self.owner.pk}/password/", {"password1": "h", "password2": "h"}).status_code, 403)
        self.assertEqual(self.client.post(f"/admin/pos/role/{manager.pk}/change/", {"name": "x"}).status_code, 403)
        self.assertEqual(self.client.get(f"/admin/pos/role/{waiter.pk}/change/").status_code, 200)
        self.assertEqual(self.client.post(f"/admin/pos/staff/{self.owner.pk}/delete/", {"post": "yes"}).status_code, 403)

    def test_add_product_with_price_and_stock(self):
        self.sign_in("manager")
        data = {"name": "Mbuzi choma", "category": self.beef.category_id, "unit": "kg", "price": "1000", "cost": "720", "active": "on",
                "track_stock": "on", "opening_stock": "12.5", "low_stock": "2", "code": ""}
        self.assertEqual(self.client.post("/admin/pos/product/add/", data).status_code, 302)
        p = Product.objects.get(name="Mbuzi choma")
        self.assertEqual((p.price, p.stock, p.moves.get().note), (1000, D("12.5"), "Opening stock"))
        page = self.client.get("/admin/")
        self.assertContains(page, "Add a product")
        self.assertContains(page, "Back to website")

    def test_change_prices_in_the_list(self):
        self.sign_in("manager")
        url = f"/admin/pos/product/?q=soda"
        form = {"form-TOTAL_FORMS": 1, "form-INITIAL_FORMS": 1, "form-0-id": self.soda.pk, "form-0-price": "95", "form-0-cost": "50",
                "form-0-active": "on", "_save": "Save"}
        self.assertEqual(self.client.post(url, form).status_code, 302)
        self.soda.refresh_from_db()
        self.assertEqual((self.soda.price, self.soda.stock), (95, 48))

    def test_product_edit_keeps_stock(self):
        self.sign_in("manager")
        r = self.client.post(f"/admin/pos/product/{self.soda.pk}/change/", {
            "name": "Soda", "category": self.soda.category_id, "price": "3.00", "cost": "1.10", "low_stock": "12", "stock": "999",
            "taxable": "on", "track_stock": "on", "active": "on", "code": ""})
        self.assertEqual(r.status_code, 302)
        self.soda.refresh_from_db()
        self.assertEqual((self.soda.price, self.soda.stock), (3, 48))
