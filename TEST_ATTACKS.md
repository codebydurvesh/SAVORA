# Test attacks (manual demo on the login page)

Three attacks to type by hand into the SAVORA login page. Each one is a real, classic attack. SAVORA's defences should stop
all three, so every attempt ends the same way: **it is blocked and nobody gets logged in.**

Only try these on your own copy of SAVORA (for example `http://localhost:3000`).

## Before you start

1. Start the app (`npm run dev`, or `npm run build` then `npm start`) and open **`/login`**.
2. Put the payload in the **Password** box. The Email box is `type="email"`, so the browser itself refuses anything that is not
   an e-mail address, and the attack would never leave the page.
3. Click the **eye icon** in the Password box so you can see the text you are typing.
4. Press **Sign in** after each attack.

For every attack use the same Email: `attacker@example.com` (it does not need to exist).

## What a blocked attack looks like

An amber box appears above the form:

> **Request blocked by SAVORA Shield (ref EVT-XXXXXXXX)**
> Your request looked unsafe, so nothing was processed.

You stay on the login page, no session is created, and no JavaScript pop-up appears.

---

## Attack 1: Cross-Site Scripting (XSS)

**What it is:** the attacker sends a piece of JavaScript instead of normal text, hoping the site stores it or shows it to other
people so the script runs in their browser (to steal a session, for example).

| Field | What to type |
|---|---|
| Email | `attacker@example.com` |
| Password | `<script>alert('XSS')</script>` |

**Expected result:** blocked with the amber notice above. No `alert` box ever appears.
**Which defence caught it:** the SAVORA Shield filter (rule `XSS-01`, "script tag"). Even if it got past the filter, React
shows text as plain text and the Content-Security-Policy refuses inline scripts.

*Second payload to try:* `<img src=x onerror=alert(1)>` (rule `XSS-03`, "inline event handler").

---

## Attack 2: NoSQL injection

**What it is:** SAVORA uses MongoDB. An attacker types a MongoDB operator such as `$ne` ("not equal") instead of a password. If
the site passed it straight to the database, "password is not null" would be true for every user and the attacker would be
logged in without knowing any password.

| Field | What to type |
|---|---|
| Email | `admin@example.com` |
| Password | `{"$ne": null}` |

**Expected result:** blocked with the amber notice above. No login.
**Which defence caught it:** the SAVORA Shield filter (rule `NOSQL-03`, "operator smuggled inside a string") plus a strict
schema that only accepts plain text for these two fields.

*Stronger version (optional):* a form can only send text, but a real attacker sends the operator as an object. Open the browser
DevTools, go to the **Console** tab on the login page and paste:

```js
fetch('/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: { $ne: null }, password: { $ne: null } }),
}).then((r) => r.json()).then(console.log);
```

It prints `success: false` and `Request blocked by SAVORA Shield (ref EVT-...)` (rule `NOSQL-01`).

---

## Attack 3: SQL injection

**What it is:** the classic `' OR '1'='1` trick. On a site that builds its database query from the typed text, it turns "password
equals X" into "password equals X **or 1 equals 1**", which is always true, so the login succeeds without a password.
(SAVORA does not use SQL, but the attack is still sent and the filter still recognises it.)

| Field | What to type |
|---|---|
| Email | `attacker@example.com` |
| Password | `' OR '1'='1' --` |

**Expected result:** blocked with the amber notice above. No login.
**Which defence caught it:** the SAVORA Shield filter (rules `SQLI-01`, "quote + OR tautology", and `SQLI-02`, "numeric
tautology").

*Second payload to try:* `admin'--` (rule `SQLI-10`, "whole-value login bypass").

---

## Show the proof afterwards

Every blocked attempt is recorded. Sign in as the **admin** account and open **`/security`**: the **Live attack feed** lists each
attack with its reference number (the same `EVT-XXXXXXXX` shown in the amber box), its type and which rule fired. The payload
is displayed there as harmless text, which is itself a demonstration of XSS protection.

## Want it automatic instead?

These kinds of attacks (and many more, 61 in total) run on their own with `simulate-attack.bat`. Only the XSS attacks: `simulate-xss.bat`. More detail
in `docs/SECURITY.md` and `docs/XSS-DEMO.md`.
