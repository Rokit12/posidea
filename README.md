# StopOver Chomazone POS

A till for a restaurant and pub, with a butchery counter and guest rooms. A department with nothing on sale does not show on the till.

| Folder | What it is | Where it runs |
|---|---|---|
| `index.html`, `site/` | The public landing page | GitHub Pages |
| `till/` | The till that staff use | GitHub Pages |
| `docs/` | Only sends old bookmarks to the till | GitHub Pages |
| `backend/` | Django: data, sign-in, admin site, staff rights | A Python host |

GitHub Pages only serves plain files and cannot run Python, so Django needs its own host. The steps below use PythonAnywhere. Any host with Python 3.10+, HTTPS and a disk that is kept between restarts will do.

## The public website

The landing page is `index.html`. Put your phone, WhatsApp, location, map link, opening hours and till number in `site/details.js`; anything left empty stays hidden. The **Menu** shows every product that is on sale, with its price:

- **Once the server is connected** (`API_URL` in `till/config.js`), it reads the prices live from Django. A change in Admin shows within a minute.
- **Until then**, customers see `site/menu.json`. On the till's Admin page choose "download the menu file" and put that file in the `site` folder in place of the old one. The device that runs the till shows its own prices as a preview.

Costs and stock levels are never sent to the website.

## Before a server is connected

Until a backend address is set in `till/config.js`, each device keeps its own data. The first time the till opens, the owner creates a sign-in, and can then add staff with roles under **Admin > Staff and rights**. `/admin/` opens the same sign-in.

These sign-ins keep people out of a shared till, but the data sits unprotected in that browser: it is not shared between devices and is lost if the browser's data is cleared. **Do not keep real sales this way.** Setting `API_URL` switches to the real server, where accounts are made in Django.

## Try it on your own computer

You need Python 3.10 or newer. Open a terminal in this folder:

```bash
cd backend
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env               # Windows: copy .env.example .env
python manage.py migrate
python manage.py setup_pos --demo  # leave out --demo to start empty
python manage.py createsuperuser   # this is the owner's sign-in
python manage.py runserver
```

In a second terminal, from this folder:

```bash
python -m http.server 8080
```

- Website: http://localhost:8080
- Till: http://localhost:8080/till/
- Admin: http://localhost:8000/admin/

The same username and password work in both.

## Put it online

### 1. Backend on PythonAnywhere

**The quick way**

1. Make an account at pythonanywhere.com. Your username becomes part of the address.
2. **Account > API token > Create a new API token.** Keep it secret.
3. Open a new **Bash** console and run:

   ```bash
   git clone https://github.com/Rokit12/posidea.git pos
   python3 pos/backend/setup_pythonanywhere.py
   ```

It asks you to choose the owner's username and password, then prints your server address. Add `--sample` to the last line to start with the sample products. To update later: `cd ~/pos && git pull && python3 backend/setup_pythonanywhere.py`.

**By hand**, if you prefer. In a Bash console there:

```bash
git clone https://github.com/Rokit12/posidea.git pos
cd pos/backend
python3 -m venv ~/posenv
source ~/posenv/bin/activate
python --version                   # note it, you need it below
pip install -r requirements.txt
cp .env.example .env
python -c "import secrets; print(secrets.token_urlsafe(50))"
nano .env
```

Fill in `.env`:

```
DEBUG=0
SECRET_KEY=the long text printed above
ALLOWED_HOSTS=yourname.pythonanywhere.com
FRONTEND_ORIGINS=https://rokit12.github.io
TILL_URL=https://rokit12.github.io/posidea/till/
```

`FRONTEND_ORIGINS` has no repository name and no slash at the end. Then:

```bash
python manage.py migrate
python manage.py setup_pos         # add --demo for sample products and rooms
python manage.py createsuperuser
python manage.py collectstatic --noinput
```

On the **Web** tab: add a web app, choose **Manual configuration**, and pick the Python version you noted. Set the virtualenv to `/home/yourname/posenv`. Open the WSGI configuration file, delete what is there, and put:

```python
import os, sys
sys.path.insert(0, "/home/yourname/pos/backend")
os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"
from django.core.wsgi import get_wsgi_application
application = get_wsgi_application()
```

Turn on **Force HTTPS** and press **Reload**. `https://yourname.pythonanywhere.com/admin/` should show the sign-in page.

### 2. Till on GitHub Pages

1. In `till/config.js`, set `API_URL: "https://yourname.pythonanywhere.com"`. Commit and push.
2. On GitHub: **Settings > Pages**, source **Deploy from a branch**, branch `main`, folder `/ (root)`.
3. After a minute or two the website is at `https://rokit12.github.io/posidea/` and the till at `https://rokit12.github.io/posidea/till/`.

## Before you open for business

In the admin site, open **Business settings** and set the name, till number, currency, time zone and tax. Prices include tax. Untick "Taxed" on products that are exempt.

Then make one account per person, so that each sale carries the right name.

## Staff and rights

In the admin site:

- **Staff**: add people, tick their roles, reset passwords. Untick *Active* when someone leaves.
- **Roles and rights**: tick what each role may do, or add roles of your own.

Changes apply immediately to what the server allows. Staff see changed buttons after they reload the till.

| Right | Manager | Cashier | Waiter | Bartender | Butcher | Receptionist | Storekeeper |
|---|---|---|---|---|---|---|---|
| Sell from the restaurant menu | yes | yes | yes |  |  |  |  |
| Sell from the pub | yes | yes | yes | yes |  |  |  |
| Sell from the butchery | yes | yes |  |  | yes |  |  |
| Take payments and open a cash shift | yes | yes |  | yes | yes | yes |  |
| Give discounts | yes |  |  |  |  |  |  |
| Void sales, remove items from saved bills | yes |  |  |  |  |  |  |
| See sales made by other staff | yes |  |  |  |  |  |  |
| Manage rooms, bookings and guests | yes |  |  |  |  | yes |  |
| Receive, count and write off stock | yes |  |  |  |  |  | yes |
| Add products and change prices | yes |  |  |  |  |  |  |
| See reports and all cash shifts | yes |  |  |  |  |  |  |
| Change business settings | yes |  |  |  |  |  |  |
| Manage staff accounts and roles | yes |  |  |  |  |  |  |

A person needs *Can sign in to this admin site* ticked to open the admin at all. Managers cannot give out a right they do not hold, and cannot change the owner's account. The server checks every right, so hiding a button is never the only protection.

## Products and prices

Anyone with the right "Add products and change prices" can do this in two places:

- **Admin page in the till:** add a product, type a new price straight into the list, or take an item off sale. "Download price list" gives a spreadsheet file; change it in Excel or Google Sheets, save it as CSV, and "Upload price list" shows what will change before saving.
- **Django admin, Products:** the same, with prices editable in the list.

A saved bill keeps the price it had when the item was added. New prices apply from the next item.

## Looking after it

**Back up every day.** Everything is in one file, `backend/db.sqlite3`. To make a safe copy while the till is in use, then download the copy:

```bash
python manage.py shell -c "import sqlite3; from django.db import connection as c; c.ensure_connection(); d = sqlite3.connect('backup.sqlite3'); c.connection.backup(d); d.close()"
```

**Update** after changing the code: `git pull`, `python manage.py migrate`, `python manage.py collectstatic --noinput`, then Reload.

**Run the tests:** `DEBUG=1 python manage.py test`

## If something goes wrong

| What you see | What to check |
|---|---|
| "Could not reach the server" | Open the backend's `/api/health/` in a browser. If it answers, `FRONTEND_ORIGINS` does not match the till's address. Fix `.env` and reload the web app. |
| Bad Request (400) on the backend | `ALLOWED_HOSTS` does not list the backend's address. |
| The admin has no styling | Run `collectstatic` and reload the web app. |
| "That address is not a till server" | `API_URL` in `till/config.js` points to the wrong place. |

## What it does not do

- It needs an internet connection. A bill in progress is kept in the browser, but it cannot be saved until the connection is back.
- Card and mobile money payments are recorded, not charged. Take the money on your card machine or phone, then record it.
- It does not read a scale directly: type the weight. USB barcode scanners that type like a keyboard work in the search box.
- It does not send invoices to a tax authority.

The Archivo font in `till/fonts` is under the SIL Open Font License.


## Receipt QR codes

After a payment the till shows a QR code, and the printed receipt carries the same one. Scanning it opens `receipt/` on the customer's phone.

- **With a server**, the code holds the bill's long random number and the page reads the receipt from Django, so a voided bill shows as void.
- **Without one**, the code itself carries the receipt. It works on any phone, but it is only a copy: someone could alter such a link, so check your own records before giving a refund.

The QR code generator in `till/js/vendor` is by Kazuhiko Arase, under the MIT licence.
