from django.contrib.auth.models import Group, Permission
from django.core.management.base import BaseCommand
from django.db import transaction

from pos.models import RIGHTS, Business, Category, Product, Room

ROLES = {
    "Manager": [code for code, _ in RIGHTS],
    "Cashier": ["sell_restaurant", "sell_pub", "sell_butchery", "take_payment"],
    "Waiter": ["sell_restaurant", "sell_pub"],
    "Bartender": ["sell_pub", "take_payment"],
    "Butcher": ["sell_butchery", "take_payment"],
    "Receptionist": ["manage_rooms", "take_payment"],
    "Storekeeper": ["manage_stock"],
}

# name, unit, price, cost, taxable, starting stock (None = not tracked), low level
DEMO = {
    ("restaurant", "Grill"): [("Grilled goat, half kilo", "each", 14, 7, True, None, 0), ("Grilled beef, half kilo", "each", 13, 6.5, True, None, 0),
                              ("Quarter chicken and chips", "each", 11, 4.5, True, None, 0), ("Beef burger", "each", 9.5, 3.8, True, None, 0)],
    ("restaurant", "Mains"): [("Beef stew and rice", "each", 10, 4, True, None, 0), ("Fried fish and ugali", "each", 12, 5.5, True, None, 0),
                              ("Vegetable curry", "each", 8.5, 2.6, True, None, 0)],
    ("restaurant", "Sides"): [("Chips", "each", 3.5, 0.9, True, None, 0), ("Sauteed greens", "each", 3, 0.7, True, None, 0),
                              ("Tomato and onion salad", "each", 2.5, 0.6, True, None, 0)],
    ("restaurant", "Drinks"): [("Tea with milk", "each", 2, 0.4, True, None, 0), ("Black coffee", "each", 2.5, 0.5, True, None, 0),
                               ("Soda, 500 ml", "each", 2.5, 1.1, True, 48, 12), ("Water, 1 litre", "each", 2, 0.6, True, 60, 12)],
    ("pub", "Beer and cider"): [("Lager, 500 ml bottle", "each", 3.5, 1.9, True, 72, 24), ("Stout, 500 ml bottle", "each", 4, 2.2, True, 48, 12),
                                ("Draught beer, pint", "each", 4.5, 1.8, True, None, 0), ("Cider, 330 ml bottle", "each", 3.8, 2, True, 36, 12)],
    ("pub", "Spirits"): [("Whisky, single", "each", 4, 1.3, True, None, 0), ("Gin, single", "each", 3.5, 1, True, None, 0),
                         ("Vodka, single", "each", 3.5, 1, True, None, 0)],
    ("pub", "Wine and mixers"): [("Red wine, glass", "each", 5, 1.9, True, None, 0), ("White wine, glass", "each", 5, 1.9, True, None, 0),
                                 ("Tonic water, 300 ml", "each", 2, 0.8, True, 40, 12)],
    ("butchery", "Beef"): [("Beef on bone", "kg", 9.9, 6.8, False, 42, 8), ("Beef boneless", "kg", 12.9, 9, False, 28, 6),
                           ("Fillet steak", "kg", 24, 16.5, False, 7.5, 3), ("Minced beef", "kg", 11.5, 7.9, False, 15, 4)],
    ("butchery", "Goat and lamb"): [("Goat meat", "kg", 14.5, 10.2, False, 22, 5), ("Lamb chops", "kg", 21, 14.8, False, 9, 3)],
    ("butchery", "Poultry"): [("Whole chicken", "each", 12, 8, False, 18, 5), ("Chicken wings", "kg", 8.5, 5.2, False, 11, 3)],
    ("butchery", "Offal and sausages"): [("Liver", "kg", 8, 4.6, False, 6, 2), ("Tripe", "kg", 6, 3.1, False, 2.5, 3),
                                         ("Beef sausages", "kg", 10.5, 6.4, False, 14, 4)],
}
ROOMS = [("101", "Single", 45), ("102", "Single", 45), ("103", "Double", 65), ("104", "Double", 65), ("201", "Twin", 70), ("202", "Family", 95)]


class Command(BaseCommand):
    help = "Creates the starting roles and settings. Safe to run again: it never changes roles you have edited."

    def add_arguments(self, parser):
        parser.add_argument("--demo", action="store_true", help="also add a sample menu, meat cuts and rooms")

    @transaction.atomic
    def handle(self, *args, **options):
        Business.load()
        for name, codes in ROLES.items():
            group, new = Group.objects.get_or_create(name=name)
            if new:
                group.permissions.set(Permission.objects.filter(content_type__app_label="pos", codename__in=codes))
                self.stdout.write(f"Added role {name}")
        if options["demo"]:
            if Product.objects.exists() or Room.objects.exists():
                self.stdout.write("Products or rooms already exist, so no samples were added.")
                return
            for n, ((dept, cat_name), products) in enumerate(DEMO.items()):
                cat, _ = Category.objects.get_or_create(department=dept, name=cat_name, defaults={"position": n})
                for name, unit, price, cost, taxable, stock, low in products:
                    Product.objects.create(category=cat, name=name, unit=unit, price=price, cost=cost, taxable=taxable,
                                           track_stock=stock is not None, stock=stock or 0, low_stock=low)
            Room.objects.bulk_create(Room(number=n, kind=k, rate=r) for n, k, r in ROOMS)
            self.stdout.write("Added sample menu, meat cuts and rooms")
        self.stdout.write(self.style.SUCCESS("Ready."))
