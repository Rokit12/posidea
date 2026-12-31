"""The admin site: staff, roles, rights, settings and records.

Access follows the same rights as the till. Someone who is not a superuser can
never hand out a right they do not hold, or change an account that outranks them.
"""
from django import forms
from django.conf import settings
from django.contrib import admin
from django.contrib.auth.admin import UserAdmin
from django.contrib.auth.models import Group, Permission, User
from django.http import HttpResponseRedirect
from django.urls import reverse
from django.utils.html import format_html_join

from . import services
from .models import (RIGHTS, Business, CashMove, Category, Order, OrderItem, Payment, Product, Role, Room, Shift, Staff,
                     Stay, StockMove)

admin.site.site_header = "StopOver Chomazone admin"
admin.site.site_title = "POS admin"
admin.site.index_title = "Manage the business"
admin.site.site_url = settings.TILL_URL
admin.site.unregister(User)
admin.site.unregister(Group)

RIGHT_ORDER = [code for code, _ in RIGHTS]


def all_rights():
    return Permission.objects.filter(content_type__app_label="pos", codename__in=RIGHT_ORDER)


def rights_of(user):
    return {p.removeprefix("pos.") for p in user.get_all_permissions() if p.startswith("pos.")}


def rights_in(group):
    return set(group.permissions.values_list("codename", flat=True))


class RightsField(forms.ModelMultipleChoiceField):
    widget = forms.CheckboxSelectMultiple

    def label_from_instance(self, obj):
        return obj.name if isinstance(obj, Permission) else str(obj)


class RightsMixin:
    """Opens an admin page to people who hold one of `rights`."""
    rights = ()
    can_add = can_change = can_delete = True

    def allowed(self, request):
        return request.user.is_active and any(request.user.has_perm(f"pos.{r}") for r in self.rights)

    def has_module_permission(self, request):
        return self.allowed(request)

    def has_view_permission(self, request, obj=None):
        return self.allowed(request)

    def has_add_permission(self, request, *args):
        return self.can_add and self.allowed(request)

    def has_change_permission(self, request, obj=None):
        return self.can_change and self.allowed(request)

    def has_delete_permission(self, request, obj=None):
        return self.can_delete and self.allowed(request)


class ReadOnly(RightsMixin):
    can_add = can_change = can_delete = False


@admin.register(Staff)
class StaffAdmin(RightsMixin, UserAdmin):
    rights = ("manage_staff",)
    list_display = ("username", "full_name", "role_list", "is_active", "is_staff", "last_login")
    list_filter = ("is_active", "groups")
    filter_horizontal = ()
    add_fieldsets = (
        (None, {"fields": ("username", "first_name", "last_name", "password1", "password2")}),
        ("Roles", {"fields": ("groups",)}),
        ("Access", {"fields": ("is_staff",)}),
    )

    @admin.display(description="name")
    def full_name(self, obj):
        return obj.get_full_name()

    @admin.display(description="roles")
    def role_list(self, obj):
        return "All rights" if obj.is_superuser else ", ".join(g.name for g in obj.groups.all()) or "None"

    def get_queryset(self, request):
        return super().get_queryset(request).prefetch_related("groups")

    def get_fieldsets(self, request, obj=None):
        if not obj:
            return self.add_fieldsets
        access = ["is_active", "is_staff"] + (["is_superuser"] if request.user.is_superuser else [])
        return (
            (None, {"fields": ("username", "password", "first_name", "last_name")}),
            ("Roles", {"fields": ("groups",), "description": "A person has every right of each role ticked here."}),
            ("Extra rights", {"fields": ("user_permissions",), "description": "Rights for this person only, on top of their roles."}),
            ("Access", {"fields": access, "description": "Untick Active when someone leaves. Their past sales are kept."}),
        )

    def formfield_for_dbfield(self, db_field, request, **kwargs):
        field = super().formfield_for_dbfield(db_field, request, **kwargs)
        if field and db_field.name == "is_staff":
            field.label, field.help_text = "Can sign in to this admin site", "They still only see the pages their rights allow."
        elif field and db_field.name == "is_superuser":
            field.label, field.help_text = "Owner", "Has every right, and cannot be changed by managers."
        return field

    def formfield_for_manytomany(self, db_field, request, **kwargs):
        me = request.user
        if db_field.name == "user_permissions":
            q = all_rights()
            if not me.is_superuser:
                q = q.filter(codename__in=rights_of(me))
            return RightsField(queryset=q.order_by("id"), required=False, label="Extra rights")
        q = Group.objects.order_by("name")
        if not me.is_superuser:
            mine = rights_of(me)
            q = q.filter(pk__in=[g.pk for g in q if rights_in(g) <= mine])
        return RightsField(queryset=q, required=False, label="Roles")

    def outranked(self, request, obj):
        me = request.user
        return obj and not me.is_superuser and (obj.is_superuser or not rights_of(User.objects.get(pk=obj.pk)) <= rights_of(me))

    def has_change_permission(self, request, obj=None):
        return super().has_change_permission(request, obj) and not self.outranked(request, obj)

    def has_delete_permission(self, request, obj=None):
        return request.user.is_active and request.user.is_superuser


@admin.register(Role)
class RoleAdmin(RightsMixin, admin.ModelAdmin):
    rights = ("manage_staff",)
    list_display = ("name", "right_list", "people")
    fields = ("name", "permissions")

    @admin.display(description="rights")
    def right_list(self, obj):
        return format_html_join("", "<div>{}</div>", ((p.name,) for p in obj.permissions.order_by("id"))) or "None"

    @admin.display(description="people")
    def people(self, obj):
        return obj.user_set.filter(is_active=True).count()

    def formfield_for_manytomany(self, db_field, request, **kwargs):
        q = all_rights()
        if not request.user.is_superuser:
            q = q.filter(codename__in=rights_of(request.user))
        return RightsField(queryset=q.order_by("id"), required=False, label="Rights")

    def outranked(self, request, obj):
        return obj and not request.user.is_superuser and not rights_in(obj) <= rights_of(request.user)

    def has_change_permission(self, request, obj=None):
        return super().has_change_permission(request, obj) and not self.outranked(request, obj)

    def has_delete_permission(self, request, obj=None):
        return request.user.is_active and request.user.is_superuser


@admin.register(Business)
class BusinessAdmin(RightsMixin, admin.ModelAdmin):
    rights = ("manage_settings",)
    can_add = can_delete = False

    def changelist_view(self, request, extra_context=None):
        return HttpResponseRedirect(reverse("admin:pos_business_change", args=[Business.load().pk]))


@admin.register(Category)
class CategoryAdmin(RightsMixin, admin.ModelAdmin):
    rights = ("manage_products",)
    list_display = ("name", "department", "position")
    list_filter = ("department",)


class ProductForm(forms.ModelForm):
    opening_stock = forms.DecimalField(label="Stock now", required=False, min_value=0, max_digits=12, decimal_places=3,
                                       help_text="How many, or how many kilos, you have now. Only used when Track stock is ticked.")


@admin.register(Product)
class ProductAdmin(RightsMixin, admin.ModelAdmin):
    rights = ("manage_products",)
    can_delete = False
    form = ProductForm
    list_display = ("name", "category", "unit", "price", "cost", "stock_now", "active")
    list_editable = ("price", "cost", "active")  # Prices can be changed straight in the list.
    list_per_page = 200
    list_filter = ("active", "category__department", "category")
    search_fields = ("name", "code")
    readonly_fields = ("stock",)

    @admin.display(description="stock", ordering="stock")
    def stock_now(self, obj):
        return services.show_qty(obj, obj.stock) if obj.track_stock else "Not tracked"

    def get_fields(self, request, obj=None):
        fields = ["name", "category", "unit", "price", "cost", "active", "taxable", "code", "track_stock"]
        return fields + (["stock", "low_stock"] if obj else ["opening_stock", "low_stock"])

    def get_readonly_fields(self, request, obj=None):
        return ("stock", "unit") if obj else ("stock",)

    def save_model(self, request, obj, form, change):
        if not change:
            obj.save()
            services.set_opening_stock(request.user, obj, form.cleaned_data.get("opening_stock") or 0)
        elif form.changed_data:
            # Save only what was edited, so a sale made meanwhile keeps its stock change.
            obj.save(update_fields=form.changed_data)


@admin.register(Room)
class RoomAdmin(RightsMixin, admin.ModelAdmin):
    rights = ("manage_products",)
    can_delete = False
    list_display = ("number", "kind", "rate", "status")


class ItemInline(ReadOnly, admin.TabularInline):
    model, extra, rights = OrderItem, 0, ("view_all_sales",)
    fields = ("name", "department", "qty", "unit", "price", "amount", "net", "note")


class PaymentInline(ReadOnly, admin.TabularInline):
    model, extra, rights = Payment, 0, ("view_all_sales", "view_reports")
    fields = ("method", "amount", "tendered", "reference", "created_at")


class CashMoveInline(ReadOnly, admin.TabularInline):
    model, extra, rights = CashMove, 0, ("view_reports",)


@admin.register(Order)
class OrderAdmin(ReadOnly, admin.ModelAdmin):
    rights = ("view_all_sales",)
    list_display = ("id", "status", "table", "total", "staff", "created_at", "closed_at")
    list_filter = ("status", "created_at", "staff")
    search_fields = ("=id", "table", "stay__guest")
    inlines = [ItemInline, PaymentInline]


@admin.register(Stay)
class StayAdmin(ReadOnly, admin.ModelAdmin):
    rights = ("manage_rooms",)
    list_display = ("guest", "room", "arrive", "depart", "status")
    list_filter = ("status", "room")
    search_fields = ("guest", "phone")


@admin.register(Shift)
class ShiftAdmin(ReadOnly, admin.ModelAdmin):
    rights = ("view_reports",)
    list_display = ("user", "opened_at", "closed_at", "opening_cash", "expected_cash", "counted_cash")
    list_filter = ("user",)
    inlines = [CashMoveInline]


@admin.register(StockMove)
class StockMoveAdmin(ReadOnly, admin.ModelAdmin):
    rights = ("manage_stock",)
    list_display = ("created_at", "product", "kind", "change", "balance", "user", "note")
    list_filter = ("kind", "product")
