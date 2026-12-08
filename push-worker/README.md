# Cardio Coach alert server

Sends the workout's 30-second and 10-second warnings to the iPhone as notification banners while you're in another app (like your music app). Runs free on Cloudflare Workers. No passwords or keys to set: it makes its own push key the first time it runs.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/kasekevin5/cardio-coach/tree/main/push-worker)

After it deploys, copy its address (ends in `.workers.dev`) into Cardio Coach → Menu → Alerts in other apps → Turn on alerts.
