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
    ("restaurant", "Grill"): [("Grilled goat, half kilo", "each", 750, 420, True, None, 0), ("Grilled beef, half kilo", "each", 600, 350, True, None, 0),
                              ("Quarter chicken and chips", "each", 550, 260, True, None, 0), ("Beef burger", "each", 450, 190, True, None, 0)],
    ("restaurant", "Mains"): [("Beef stew and rice", "each", 350, 150, True, None, 0), ("Fried fish and ugali", "each", 600, 300, True, None, 0),
                              ("Vegetable curry", "each", 300, 100, True, None, 0)],
    ("restaurant", "Sides"): [("Chips", "each", 150, 45, True, None, 0), ("Sauteed greens", "each", 80, 25, True, None, 0),
                              ("Tomato and onion salad", "each", 70, 20, True, None, 0)],
    ("restaurant", "Drinks"): [("Tea with milk", "each", 50, 12, True, None, 0), ("Black coffee", "each", 100, 25, True, None, 0),
                               ("Soda, 500 ml", "each", 80, 50, True, 48, 12), ("Water, 1 litre", "each", 80, 35, True, 60, 12)],
    ("pub", "Beer and cider"): [("Lager, 500 ml bottle", "each", 250, 165, True, 72, 24), ("Stout, 500 ml bottle", "each", 280, 190, True, 48, 12),
                                ("Draught beer, pint", "each", 300, 150, True, None, 0), ("Cider, 330 ml bottle", "each", 300, 200, True, 36, 12)],
    ("pub", "Spirits"): [("Whisky, single", "each", 250, 110, True, None, 0), ("Gin, single", "each", 200, 80, True, None, 0),
                         ("Vodka, single", "each", 200, 80, True, None, 0)],
    ("pub", "Wine and mixers"): [("Red wine, glass", "each", 400, 180, True, None, 0), ("White wine, glass", "each", 400, 180, True, None, 0),
                                 ("Tonic water, 300 ml", "each", 100, 60, True, 40, 12)],
    ("butchery", "Beef"): [("Beef on bone", "kg", 650, 520, False, 42, 8), ("Beef boneless", "kg", 800, 640, False, 28, 6),
                           ("Fillet steak", "kg", 1200, 900, False, 7.5, 3), ("Minced beef", "kg", 750, 600, False, 15, 4)],
    ("butchery", "Goat and lamb"): [("Goat meat", "kg", 900, 720, False, 22, 5), ("Lamb chops", "kg", 1100, 850, False, 9, 3)],
    ("butchery", "Poultry"): [("Whole chicken", "each", 600, 450, False, 18, 5), ("Chicken wings", "kg", 550, 400, False, 11, 3)],
    ("butchery", "Offal and sausages"): [("Liver", "kg", 700, 520, False, 6, 2), ("Tripe", "kg", 400, 250, False, 2.5, 3),
                                         ("Beef sausages", "kg", 650, 450, False, 14, 4)],
}
ROOMS = [("101", "Single", 1500), ("102", "Single", 1500), ("103", "Double", 2500), ("104", "Double", 2500), ("201", "Twin", 2800), ("202", "Family", 4000)]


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
