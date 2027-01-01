from django.urls import path

from . import views as v

urlpatterns = [
    path("health/", v.health),
    path("menu/", v.public_menu),
    path("receipt/<uuid:key>/", v.public_receipt),
    path("login/", v.login),
    path("me/", v.me),
    path("password/", v.change_password),
    path("catalog/", v.catalog),
    path("categories/", v.category_save),
    path("categories/<int:pk>/", v.category_save),
    path("products/", v.product_save),
    path("products/<int:pk>/", v.product_save),
    path("stock/", v.stock),
    path("orders/", v.orders),
    path("orders/<int:pk>/", v.order_detail),
    path("orders/<int:pk>/void/", v.order_void),
    path("shift/", v.shift),
    path("shift/<str:action>/", v.shift_action),
    path("guests/", v.guests),
    path("rooms/", v.rooms),
    path("rooms/<int:pk>/", v.room_save),
    path("stays/", v.stay_new),
    path("stays/<int:pk>/", v.stay_detail),
    path("stays/<int:pk>/<str:action>/", v.stay_act),
    path("reports/", v.reports),
]
