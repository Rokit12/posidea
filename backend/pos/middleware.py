import zoneinfo

from django.utils import timezone

from .models import Business


class BusinessTimezoneMiddleware:
    """Runs every request in the time zone chosen in Business settings."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        with timezone.override(zoneinfo.ZoneInfo(Business.load().timezone)):
            return self.get_response(request)
