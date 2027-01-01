#!/usr/bin/env python3
"""Puts this backend online on PythonAnywhere. Safe to run again after an update.

In a PythonAnywhere Bash console:

    git clone https://github.com/Rokit12/posidea.git pos
    python3 pos/backend/setup_pythonanywhere.py
"""
import getpass
import json
import os
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
TILL_ORIGIN, TILL_URL = "https://rokit12.github.io", "https://rokit12.github.io/posidea/till/"
MARK = "# Written by setup_pythonanywhere.py"

user = os.environ.get("PA_USER") or getpass.getuser()
token = os.environ.get("API_TOKEN", "")
site = os.environ.get("PYTHONANYWHERE_SITE", "www.pythonanywhere.com")
domain = f"{user.lower()}.{os.environ.get('PYTHONANYWHERE_DOMAIN', 'pythonanywhere.com')}"
api_root = os.environ.get("PA_API_ROOT", f"https://{site}") + f"/api/v0/user/{user}/webapps/"
wsgi_file = Path(os.environ.get("PA_WSGI_DIR", "/var/www")) / f"{domain.replace('.', '_')}_wsgi.py"
venv = Path(os.environ.get("PA_VENV", Path.home() / ".virtualenvs" / "posenv"))
python = venv / "bin" / "python"


def stop(message):
    sys.exit(f"\nStopped: {message}")


def step(message):
    print(f"\n>> {message}", flush=True)


def run(*args, **kw):
    if subprocess.run([str(a) for a in args], cwd=HERE, **kw).returncode:
        stop("the step above failed. Copy the last lines and send them to whoever helps you, but leave out passwords.")


def call(method, path="", **data):
    body = "&".join(f"{k}={urllib.request.quote(str(v), safe='')}" for k, v in data.items()).encode() if data else None
    request = urllib.request.Request(api_root + path, body, {"Authorization": f"Token {token}"}, method=method)
    try:
        with urllib.request.urlopen(request, timeout=90) as r:
            text = r.read().decode()
            return r.status, json.loads(text) if text else None
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()[:300]
    except urllib.error.URLError as e:
        stop(f"PythonAnywhere did not answer ({e.reason}). Try again in a minute.")


if not token:
    stop("there is no API token yet.\n  1. Open the Account page, then the API token tab, and press Create a new API token.\n"
         "  2. Close this console and open a NEW Bash console.\n  3. Run this command again.")
if sys.version_info < (3, 10):
    stop("Python 3.10 or newer is needed. Run this with a newer one, such as python3.13.")

status, apps = call("GET")
if status != 200:
    stop(f"PythonAnywhere refused the API token ({status}). Create a new one, then open a new console.")
exists = any(a["domain_name"].lower() == domain for a in apps)
if exists and wsgi_file.exists() and MARK not in wsgi_file.read_text() and "--replace" not in sys.argv:
    stop(f"{domain} already runs something else. To replace it, run this again with --replace at the end. A copy of its WSGI file will be kept.")

step("Installing Django (a few minutes the first time)")
if not python.exists():
    run(sys.executable, "-m", "venv", venv)
run(python, "-m", "pip", "install", "-q", "--no-cache-dir", "-r", "requirements.txt")

env_file = HERE / ".env"
if env_file.exists():
    step("Keeping the settings already in .env")
else:
    step("Writing the settings")
    env_file.touch(mode=0o600)
    env_file.write_text(f"DEBUG=0\nSECRET_KEY={secrets.token_urlsafe(50)}\nALLOWED_HOSTS={domain}\n"
                        f"FRONTEND_ORIGINS={TILL_ORIGIN}\nTILL_URL={TILL_URL}\n")

step("Preparing the database")
if "--sample" in sys.argv:
    setup = ["setup_pos", "--demo"]
else:
    setup = ["setup_pos"]
run(python, "manage.py", "migrate", "-v", "0")
run(python, "manage.py", *setup)
run(python, "manage.py", "collectstatic", "--noinput", "-v", "0")

owners = subprocess.run([str(python), "manage.py", "shell", "-v", "0", "-c",
                         "from django.contrib.auth.models import User; print('owners', User.objects.filter(is_superuser=True, is_active=True).count())"],
                        cwd=HERE, capture_output=True, text=True).stdout
if "owners 0" in owners:
    step("Create the owner's sign-in. Nothing shows while you type the password; that is normal.")
    run(python, "manage.py", "createsuperuser")

step("Putting it online")
version = f"python{sys.version_info.major}{sys.version_info.minor}"
if not exists:
    status, answer = call("POST", domain_name=domain, python_version=version)
    if status not in (200, 201):
        stop(f"PythonAnywhere would not create the web app ({status}): {answer}")
status, answer = call("PATCH", f"{domain}/", virtualenv_path=venv, source_directory=HERE, python_version=version, force_https="true")
if status != 200:
    stop(f"PythonAnywhere would not change the web app ({status}): {answer}")
if wsgi_file.exists() and MARK not in wsgi_file.read_text():
    wsgi_file.with_suffix(".before-pos").write_text(wsgi_file.read_text())
wsgi_file.write_text(f"""{MARK}
import os
import sys

sys.path.insert(0, {str(HERE)!r})
os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"

from django.core.wsgi import get_wsgi_application

application = get_wsgi_application()
""")
status, answer = call("POST", f"{domain}/reload/")
if status != 200:
    stop(f"it is installed, but the reload failed ({status}). Open the Web page and press the green Reload button.")

address = f"https://{domain}"
health = os.environ.get("PA_HEALTH", f"{address}/api/health/")
for _ in range(10):
    time.sleep(2)
    try:
        with urllib.request.urlopen(health, timeout=20) as r:
            if json.load(r).get("ok"):
                print(f"\nDone. Your server is running.\n\n  Admin:          {address}/admin/\n  Server address: {address}\n\n"
                      "Put the server address in till/config.js to connect the till.")
                break
    except (urllib.error.URLError, ValueError, TimeoutError):
        pass
else:
    print(f"\nIt is installed, but {address} did not answer yet. Open {address}/admin/ in a minute.\n"
          "If it shows an error, look at the error log on the Web page.")
