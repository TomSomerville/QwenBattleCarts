# BattleCarts

An N64-style kart racer for the browser (Three.js + Vite) with all-original karts, drivers and course,
plus a local AI asset pipeline (ComfyUI + SDXL + Hunyuan3D 2.1 + Blender) for generating textures,
icons, sprites and low-poly 3D models on your own GPU.

## Play

Double-click **BattleCarts** on the desktop (or `Start BattleCarts.bat` in this folder). It installs
dependencies on first run, builds the game, starts the server on **port 80** and opens
http://localhost in your browser. Close the window to stop the server.

From a terminal: `npm start` (build + serve) or `npm run dev` (hot reload). Both serve on port 80, and
fall back to 3000 if something else is using 80. Set `PORT=xxxx` to choose a different port.
Add `?autopilot` to the URL to let the AI drive your kart (demo/testing).

### Multiplayer

1. Type your name on the title screen and click **PLAY ONLINE**.
2. **Create a lobby**, or **Join** one from the list.
3. In the lobby, pick your kart and chat. The host (★) sets laps, CPU fill (top the field up to 2–8
   karts with CPUs) and CPU skill, then presses **START RACE**.
4. After the race, **BACK TO LOBBY** for the next one.

Up to 8 racers per lobby. Lobbies that are mid-race can't be joined until the race ends. If the host
leaves, the next player becomes host and takes over the CPU karts.

**Who can connect:** the server window prints a **Same network** address (e.g. `http://192.168.1.40`).
Friends on your Wi-Fi/LAN open that address. The first time it runs, Windows Firewall asks whether to
allow Node.js; allow it on **Private networks**. Friends outside your network need port 80
forwarded on your router to this PC, or a tunnel (e.g. Cloudflare Tunnel) pointed at http://localhost.

**HTTPS:** when the Let's Encrypt cert is in `C:\Certbot\live\battlecarts.beached.ninja\`, the server also
listens on **443** (forward it on the router) and sends http://battlecarts.beached.ninja to
https://battlecarts.beached.ninja. LAN and localhost addresses stay on plain HTTP. Override with `DOMAIN`,
`CERT_DIR` or `HTTPS_PORT`. The cert was issued with a manual DNS challenge, so renew it before it expires
(2027-01-12) by re-running, elevated, and adding the TXT record it asks for at Porkbun:
`certbot certonly --manual --preferred-challenges dns -d battlecarts.beached.ninja --key-type ecdsa`.
A running server picks up the renewed cert within an hour.

**How the netcode works:**
- Each browser simulates its own kart and sends its state 20 times a second; other karts are
  smoothed and extrapolated.
- Item use is broadcast so every client simulates the same projectiles. Hits are decided by the
  machine that owns the kart being hit, which then tells everyone to remove the item or show the
  explosion.
- The host's browser drives the CPU karts.
- The server (`server/index.js`) only manages lobbies and relays messages.

| Action | Keyboard | Controller (Xbox / PlayStation / Switch Pro) |
|---|---|---|
| Gas | ↑ or W | A / ✕ |
| Brake / reverse | ↓ or S | B / ○ |
| Steer | ← → or A D | Left stick (analog) or D-pad |
| Drift (hop) | Shift | RB / R1 |
| Fire weapon | Space (hold ↓ to throw a grenade backwards) | R2 or L2 / RT or LT (also X / □, LB / L1). Stick ↓ to throw back |
| Pause | Esc | Menu / Options |
| Pixel (N64) mode on/off | P | View / Share |
| Mute | M | |

**Controllers:** plug one in (USB or Bluetooth) and press any button. Every screen can be driven with
it: D-pad/stick to move, A to select, B to go back, Start to begin. Left/right changes dropdowns. On-screen
prompts switch to your controller's button names, and it rumbles on hits, boosts and item pickups
(Chrome/Edge). Controller players going online without typing a name get a `Racer####` handle. If a
controller disconnects mid-race, a solo race pauses.

Drift through a corner and release for a mini-turbo (orange sparks = small, blue = big).

### Karts

| Kart | Driver | Speed | Accel | Handling | Weight |
|---|---|---|---|---|---|
| Rustbucket | Gus Grimbolt | 4 | 2 | 2 | 5 |
| Zipline | Pip Sparrow | 2 | 5 | 5 | 1 |
| Thunderhog | Bolt Brannigan | 3 | 3 | 3 | 3 |
| Comet | Vera Voltz | 5 | 3 | 1 | 2 |

### Weapons (from ? crates)

| Item | Behaviour |
|---|---|
| Oil Slick | Dropped behind you. The first kart to drive over it spins out, then it's gone. |
| Heat-Seeker | Follows the track, then homes in on the racer one place ahead and explodes on them. |
| Grenade | Lobbed forward in a straight line and explodes on the first kart or wall it hits (blast radius). Hold ↓ to throw it backwards. |
| Booby Trap | Dropped behind you, looks exactly like a normal crate, explodes on whoever touches it. |
| Shield | 10 s of immunity to all weapons and to environment effects (grass slowdown, glue traps). |
| NOX | Doubles your top speed for 5 s. |

Item odds depend on race position (leaders get more traps, back-markers get more missiles and NOX).

### Course: Sunset Gulch

A desert circuit about 1.5 km long: a start straight, a sweeping right, S-bends, a hairpin and a long left
back to the line. It has three rows of item crates, yellow glue traps (heavy slowdown), boost pads, and grass
shoulders that slow you down.

## Code map

| File | What |
|---|---|
| `src/main.js` | Game loop, race flow (solo + online), HUD, camera, menus |
| `src/net.js`, `src/lobby.js` | WebSocket client and the lobby browser / lobby room screens |
| `server/index.js` | Node server: serves the game, runs lobbies, relays race traffic |
| `src/kart.js` | Arcade kart physics, drift/mini-turbo, hits, shield/NOX |
| `src/items.js` | Crates, booby traps, oil, missiles, grenades, explosions |
| `src/ai.js` | CPU drivers and their item tactics |
| `src/track.js` | Course spline, mesh building, hazards, track queries |
| `src/models.js` | Procedural low-poly karts and props, plus GLB loading |
| `src/assets.js` | Procedural textures and icons, with overrides from the pipeline manifest |
| `src/config.js` | Kart stats, item odds, tuning constants |

Everything is procedural by default. Any entry in `public/assets/manifest.json` (written by the pipeline)
overrides the built-in version. Delete an entry, or run `pipeline.bat revert <id>`, to go back.

## Asset pipeline (local, GPU)

```
prompt ─SDXL─▶ concept.png ─BiRefNet─▶ cutout.png ─Hunyuan3D 2.1─▶ raw.glb ─Blender n64ify─▶ public/assets/models/<id>.glb
                                   └─▶ (textures / icons / sprites: downscale to 64px, palette-reduce, background removed)
```

Installed in `tools/` (gitignored): ComfyUI portable (CUDA 13), SDXL base 1.0, Hunyuan3D 2.1 (native
ComfyUI nodes) and BiRefNet. Blender 5.1 handles cleanup: voxel remesh, QuadriFlow down to a triangle
budget, flat 15-bit per-face colours, auto-orientation and GLB export with a preview render.

```bat
pipeline\setup.ps1          :: one-time install (already done on this PC); safe to re-run
pipeline\start-comfy.bat    :: start ComfyUI on http://127.0.0.1:8189 (8188 left free for ComfyUI Desktop)
pipeline\pipeline.bat status
pipeline\pipeline.bat list
pipeline\pipeline.bat build kart_comet              :: one asset (~60 s for a model, ~8 s for an image)
pipeline\pipeline.bat build icons textures sprites  :: by type, or 'all'
pipeline\pipeline.bat build NOX --force             :: regenerate (change the seed/prompt in assets.json first)
pipeline\pipeline.bat build kart_comet --stage concept   :: stop after the image, to check it
pipeline\pipeline.bat import my_kart.glb --id kart_rustbucket --tris 1500   :: your own Blender model
pipeline\pipeline.bat revert kart_comet             :: back to the built-in version
```

- Recipes (prompt, seed, triangle budget, in-game length) live in `pipeline/assets.json`. Global style,
  negative prompt and the ComfyUI URL are in `pipeline/pipeline.config.json`.
- Work files are written to `pipeline/work/<id>/`: `concept.png`, `cutout.png`, `raw.glb`, `preview.png`.
  Stages are cached, so re-running `build` without `--force` only redoes the Blender step.
- If a model faces backwards in-game, set `"yaw": 180` on its entry in `public/assets/manifest.json`.
- Blender round trip: on the kart-select screen, **Export base models** downloads the built-in karts as
  GLB. Edit them in Blender, export, then run `pipeline.bat import`.
- Model convention: front = glTF +Z (Blender −Y), Y up, ground at 0. The game rescales models to the
  recipe's `length`.
