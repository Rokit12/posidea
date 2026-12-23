"""Sign-in for the till.

The till runs on another domain (GitHub Pages), so it cannot use cookies.
It gets a signed token that expires, and that stops working as soon as the
person's password changes or the account is switched off.
"""
from django.conf import settings
from django.contrib.auth.models import User
from django.core import signing
from django.utils.crypto import constant_time_compare
from rest_framework.authentication import BaseAuthentication, get_authorization_header
from rest_framework.exceptions import AuthenticationFailed

SALT = "pos.till-token"


def make_token(user):
    return signing.dumps({"u": user.pk, "h": user.get_session_auth_hash()[:24]}, salt=SALT)


class TillTokenAuthentication(BaseAuthentication):
    def authenticate_header(self, request):
        return "Bearer"

    def authenticate(self, request):
        parts = get_authorization_header(request).split()
        if len(parts) != 2 or parts[0].lower() != b"bearer":
            return None
        expired = AuthenticationFailed("Your sign-in has ended. Sign in again.")
        try:
            data = signing.loads(parts[1].decode("ascii"), salt=SALT,
                                 max_age=settings.TILL_LOGIN_HOURS * 3600)
            user = User.objects.get(pk=data["u"], is_active=True)
        except (signing.BadSignature, UnicodeDecodeError, User.DoesNotExist, KeyError, TypeError):
            raise expired
        if not constant_time_compare(data["h"], user.get_session_auth_hash()[:24]):
            raise expired
        return user, None
