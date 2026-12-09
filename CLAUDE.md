# Cardio Coach — project brief

Kevin's personal treadmill cardio app and cardio guide. It started as a knee-safe return-to-running plan after a right-knee injury (basketball, Sept 2026), and is now built for three things at once: **protect the knee, build stamina, burn fat.**

## How Kevin works on this
- He tests every change on a real workout and sends patch notes. Ship small, testable changes.
- Step-by-step setup instructions go **one step at a time**; wait for him to confirm each step before sending the next.
- This is his first app online: give plenty of detail in each step — exactly where to tap, what the screen should look like, and what to do if it looks different. No jargon without a plain explanation.
- Be a direct coach: say plainly when an idea won't work and offer the better option.

## Hard rules for the app
- **Never pause his music.** Cues play over music at full volume with the audio session kept `ambient`. "Lower it" (ducking) was removed in v17: on his iPhone (iOS 18.7) no method lowered the music and the test paused it. Don't bring it back. Speech only runs when voice is on.
- Warn before every treadmill change (30 s heads-up, 10 s chime, 3-2-1) so he never runs through one.
- Knee check after every session. Pain, swelling, buckling, locking or tingling → level drops and the app tells him to get it checked.
- **No workout order (v19).** Kevin picks the workout that matches his day; never prompt about order, owed or skipped workouts.

## Current design (v2)
- Home-screen web app (iPhone, full screen, offline) hosted on GitHub Pages from this repo; data syncs to his own Google Sheet through `Code.gs` (Apps Script web app + sync key).
- Week: 6 × 30-min cardio sessions after lifts — Push 1 (Run Intervals), Pull 1 (Run + Hills), Legs 1 (Hill Walk), Push 2 (Surges), Pull 2 (Long Run), Legs 2 (Power Walk). Sunday rest.
- Each session type has levels 1–8. Long Run level 8 = 30 min nonstop.
- **Pre-workout check-in:** body (fresh / normal / tired or sore / getting over sick) → what he wants today (push it / build stamina / lighter version / steady fat burn / easy recovery). Sick → easy walk only. Only push and build-stamina days change levels.
- **Lifting-day check-in (v18):** after body → what are you training today (Push / Pull / Legs / Upper / Full body / No lifting; the slot's lift is pre-picked) → when (after / before / both) → goal → workout pick. Legs day recommends Hill Walk / Power Walk; full-body day avoids Run Intervals, Surges, Long Run. Picking a clashing workout shows a warning and that session can't drop a level for not finishing (knee flags still drop). Before lifting = 8-min warm-up that never counts; "both" = warm-up, then a "Go lift" screen that waits for the main cardio. History rows store `lift`, `when`, `warn`.
- **Direction (Dec 9, 2026):** the commercial-app ideas are being added into this personal app one at a time and tested by Kevin first (plan: Claude Doc "Cardio App — Product Plan v1"). Next up: one treadmill medal ladder (Bronze→Diamond × 10, medal tests between level 10 and next level 1) replacing the six 1–8 levels; then comebacks/inactivity. Competitions wait.
- **Post-workout questions:** finished? → how hard? → knee? Finished and not hard = level up; finished but hard = stay; didn't finish = down one.
- 8-bit runner + round tracker; full plan view.
- ▲▼ on the workout screen sit on the **Next** card: they change the next step and every later step of that kind (runs/surges or walks), never the step he's on. Kept at the end only if finished with no knee issue.
- **Alerts in other apps:** `push-worker/` is a free Cloudflare Worker (Durable Object alarms + Web Push, VAPID key made on first use, no secrets). When the app is hidden mid-workout it POSTs the upcoming 30 s / 10 s warnings to `/schedule`; coming back POSTs `/cancel`. `sw.js` shows the banners. Kevin deploys it to his own Cloudflare account with the Deploy button and pastes its URL into Menu → Alerts in other apps.
- Sound and alert settings save on tap, to the phone and to the synced Sheet data (`snd`, `meta.sndAt`), and stay until he changes them.

## Roadmap (agreed Dec 2026)
1. ✅ Pre-workout check-in that adapts the day.
2. Goal tracks after the 30-min nonstop run, all three:
   - **Army fitness test 2-mile run** (Army Diver goal) — pace work toward a target time.
   - **Basketball ready** — repeat sprints and fast recovery; return to basketball planned around end of 2026 / early 2027.
   - **Longer runs** — build to 45–60 min nonstop and a faster 5K.
3. Fat-burn focus inside the 30-min slots (steady incline work, weekly minutes tracker). Fat loss is mostly diet; the app supports it, it can't replace it.
4. Progress view: weekly minutes, level history, streaks.

## Files
- `index.html` — the whole app (`APP_VERSION`, shown at the bottom of the Menu, must match the number in `sw.js` CACHE). `sw.js` — offline cache (bump `CACHE` on every release). `manifest.webmanifest`, `icon-*.png`.
- `push-worker/` — alert server (Cloudflare Worker).
- `Code.gs` — Google Sheet backend (History, Levels, hidden `_state` tabs).
- Old version: "Knee-Safe Cardio" artifact in Claude, with a Menu → "Move to the new app" export code.
