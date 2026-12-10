# EMPIRE CITY

A multiplayer open-world sandbox in the browser. Up to 8 players share a New York–style island city with traffic, pedestrians, police, missions, shops, cars, motorbikes, helicopters and boats. Built with three.js and a Node.js WebSocket server.

## Run it locally

```bash
npm install
npm start
```

Then open http://localhost:3000. Open a second browser window (or another computer on your network) to test multiplayer.

## Deploy on Render

1. Push this folder to a GitHub repo.
2. In Render, choose **New > Blueprint** and pick the repo. `render.yaml` sets up a free Node web service (build `npm install`, start `npm start`, health check `/healthz`).
   - Or choose **New > Web Service** and use the same build and start commands.
3. Open the `.onrender.com` URL and share it with friends.

WebSockets work on Render out of the box; the client connects to `/ws` on the same host.

### Saving progress (important)

Player progress (money, weapons, owned vehicles, stats) is saved on the server:

- **With `DATABASE_URL` set** it uses Postgres (a `players` table is created automatically). Add the variable under your service's **Environment** tab. Any Postgres URL works (Render Postgres, Neon, Supabase, etc.).
- **Without it** saves go to `data/players.json`. On Render's free plan the disk is wiped on every restart and redeploy, so saves won't last. Use a database, or a paid instance with a persistent disk and set `DATA_DIR` to the disk's mount path.

Render's free Postgres databases expire 30 days after creation, so for long-term saves use a paid Render database or another Postgres provider.

Each player's save is tied to a private token stored in their browser. In the pause menu (Esc) they can copy a **save code** to continue on another device.

### Free-tier notes

- Free Render services sleep after about 15 minutes with nobody connected; the first visit afterwards takes 30–60 seconds to wake up.
- The server is light (30 Hz simulation, ~30 KB/s per player), so 8 players run fine on the free plan.

## Controls

| Key | Action |
| --- | --- |
| WASD | Move / drive |
| Mouse | Look (click the game to capture the mouse) |
| Arrow keys | Turn the camera |
| Shift | Sprint · helicopter down |
| Space | Jump · handbrake · helicopter up |
| F | Enter / exit / carjack |
| E | Use shop · Q/E roll in helicopter |
| LMB / RMB | Shoot / aim (drive-by with pistol or SMG) |
| R | Reload |
| 1–7, wheel | Switch weapon |
| X | Wheelie on motorbikes |
| H | Horn · L siren (police car) |
| C | Camera distance |
| M | Map (click to set a GPS route) |
| P | Phone: jobs, garage, players |
| T | Chat · Tab players · Esc pause and settings |

If a browser blocks mouse capture (for example the Claude app's built-in browser), the game switches to free-mouse mode: move the mouse to look, push it to the screen edge to keep turning, or use the arrow keys.

## Gameplay

- **Jobs** (phone or the green J marker): Courier Run, Hot Car Delivery, Contract Hit, Street Race, Skyline Tour (helicopter), Harbor Run (boat).
- **Gun stores** (red G): pistol, SMG, shotgun, carbine, sniper, rocket launcher, ammo, armor.
- **Empire Motors** (blue C): buy cars, bikes, a speedboat and a helicopter; call them from your phone garage.
- **Spray & Repair** (orange S): fixes your ride and clears your wanted level if the cops can't see you.
- **Hospitals** (white H): heal; you respawn here after being wasted.
- **Police**: crimes raise your wanted level (1–5 stars). Cop cars chase and shoot; 4+ stars sends helicopters. Break line of sight to escape, or get busted if you stand still near a cop.
- **PvP**: shoot or run over other players for a $300 bounty.

## Graphics presets

Pick one on the start screen or in the pause menu.

- **Low**: laptops and integrated graphics, no shadows or post-processing.
- **Medium**: shadows, bloom, 512 px textures.
- **High**: 4K shadow maps, MSAA, 1024 px textures, fire escapes and dense rooftop detail.
- **Ultra**: real-time water reflections, GTAO ambient occlusion, 8K shadows, max draw distance and particle counts.

Everything is procedural: PBR building facades with normal, roughness and emissive maps, a day/night cycle (24 real minutes per in-game day), weather (clear, cloudy, rain with wet roads and lightning, fog), lit windows and street lamps at night, volumetric-style clouds, and synthesized audio.

## Project layout

```
server.js           HTTP static server + WebSocket entry (uses $PORT)
server/game.js      Authoritative sim: players, economy, traffic, peds, police, missions
server/storage.js   Postgres or JSON-file saves
shared/world.js     Deterministic city generator used by both server and client
shared/defs.js      Vehicles, weapons, prices, missions
public/             Client (three.js): rendering, physics, HUD, audio
```
