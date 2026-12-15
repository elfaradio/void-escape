# VOID ESCAPE

**A cinematic 3D space survival shooter for the browser, built with Three.js.**

> *Year 2187. The Ares Fleet has been destroyed at Kepler-442. You are the last pilot still flying.
> Escape the asteroid belt, run the glacial obstacle range, break through the Hegemony patrol,
> recover the fleet's data cores from a minefield, defeat the dreadnought that guards the
> Tharsis Gate — and jump to hyperspace.*

Two ways to play: a **five-level campaign**, each level with its own mission, and an
**Endless Run**, an infinite obstacle course that keeps getting faster and harder to handle.

Every ship, asteroid, planet, nebula, texture, sound effect and music track in the game is
**generated procedurally at runtime**. No external art or audio files are needed, and the game
runs with `npm install && npm run dev`.

---

## Contents

1. [Quick start](#quick-start)
2. [How to play](#how-to-play)
3. [Features](#features)
4. [Project structure](#project-structure)
5. [Architecture](#architecture)
6. [Computer Graphics concepts — where they are implemented](#computer-graphics-concepts)
7. [Replacing assets (custom ship model, soundtrack)](#replacing-assets)
8. [Performance and quality settings](#performance-and-quality-settings)
9. [Deployment (Vercel / GitHub Pages)](#deployment)
10. [Debug options](#debug-options)
11. [Browser support](#browser-support)
12. [Credits](#credits)

---

## Quick start

Requirements: **Node.js 18+** (tested with Node 22) and a browser with **WebGL 2**
(current Chrome, Edge, Firefox or Safari).

```bash
npm install        # install dependencies (three, vite, fonts)
npm run dev        # start the dev server → http://localhost:5173
npm run build      # production build → dist/
npm run preview    # serve the production build locally
```

---

## How to play

Your ship always flies forward. Steer around hazards, shoot what you can, and complete each
level's mission (shown under the level name at the top of the screen).

| Key | Action |
| --- | --- |
| **W / ↑** | Climb |
| **S / ↓** | Dive |
| **A / ←** | Strafe left |
| **D / →** | Strafe right |
| **Space** | Fire the dual laser cannons (hold for auto-fire) |
| **Shift** | Boost (drains energy) |
| **Q / E** | Barrel roll left / right (enemy bolts pass through you while rolling) |
| **R** | Toggle the energy shield |
| **C** | Cycle camera: chase → cockpit → cinematic |
| **Esc / P** | Pause / resume |
| **M** | Mute / unmute |

Menus can be driven with the keyboard (↑ ↓, Enter, Esc) or the mouse.

### Ship systems

| System | Start | Notes |
| --- | --- | --- |
| Hull | 100 | Reaches 0 → mission failed |
| Energy | 100 | Lasers cost 1.1 per shot, boost drains 20/s, regenerates 6/s |
| Shield | 100 | While active it absorbs damage and drains 7/s; recharges when off |
| Score | 0 | High score is stored in `localStorage` |

**Damage:** asteroid impact −20 · enemy projectile −10 · collision with an enemy ship −25 ·
energy barrier −26 · laser fence −20 · mine blast −22 (scaled down on Easy and Normal).

### Power-ups

| Power-up | Effect |
| --- | --- |
| Repair kit (green cross) | +25 hull |
| Energy crystal (cyan crystal) | +20 energy |
| Shield booster (blue sphere) | 8 s of full protection, +50 shield charge |
| Rapid fire (orange rounds) | 10 s of double fire rate with no energy cost |
| Score multiplier (magenta knot) | ×2 points for 15 s |
| Data core (gold cube) | Minefield mission objective, +300 |

### Obstacle course

The Gauntlet, the Minefield and Endless Run use these course elements:

| Element | What to do |
| --- | --- |
| **Nav gate** (glowing green ring) | Fly through the centre. Consecutive gates build a streak bonus. |
| **Energy barrier** (red hexagon wall) | Steer through the opening outlined in green. |
| **Laser fence** (sweeping red beams) | Watch the rhythm and pass where the beam isn't. |
| **Gold shards** | Fly through the trails for points and a little energy. |
| **Proximity mine** (spiked sphere, blinking light) | Beeps when it arms. Shoot it first; it sets off nearby mines. |
| **Blast door** (armoured wall, yellow hazard seam) *Endless Run* | Solid from edge to edge. Shoot every lock on the seam and the halves slide apart. Reach it closed and you smash into it. |
| **Blockade ship** (gunship in an orange-shielded opening) *Endless Run* | Its shield seals the only opening and it shoots back. Destroy it, then fly through. |
| **Moving barrier** *Endless Run* | An energy barrier whose opening slides side to side or up and down. Follow it. |
| **Laser rotor** (magenta blades in a ring) *Endless Run* | Spinning blades through a hub. Pass between them, away from the hub. |

Squeezing past a laser fence or rotor blade by a hair scores a **close call** bonus.

### Scoring

| Event | Points |
| --- | --- |
| Scout destroyed | 100 |
| Fighter destroyed | 250 |
| Heavy gunship destroyed | 500 |
| Asteroid destroyed | 50 |
| Power-up collected | 25 |
| Torpedo shot down | 40 |
| Boss weak point destroyed | 750 |
| Nav gate (+50 for each gate in a streak, up to +200) | 150 |
| Energy barrier threaded | 100 |
| Gold shard | 10 |
| Mine destroyed | 60 |
| Blast-door lock destroyed / door breached | 40 / 200 |
| Blockade ship destroyed | 400 |
| Laser rotor passed | 100 |
| Close call (fence or rotor) | 50 |
| Data core recovered | 300 |
| Level complete | 1000 |
| Dreadnought destroyed | 5000 |
| Endless Run: sector cleared | 500 × sector |
| Endless Run: distance | 5 per 250 m |

The campaign and Endless Run keep separate records in `localStorage`. Endless Run also
records your best distance.

### Campaign levels

Each level ends when its mission is complete, and the HUD shows your progress.

1. **Asteroid Belt**: *collect 6 energy crystals.* Blue/purple nebula and a blue ocean planet.
   A dense asteroid field that gets thicker over time, and tutorial hints. Checkpoint at 30 s.
2. **The Gauntlet**: *fly through 12 nav gates.* A glacial rift with a ringed ice giant. An
   obstacle range of gates, energy barriers, laser fences and shard trails that speeds up as you
   progress. Checkpoint at 6 gates.
3. **Hostile Territory**: *destroy the patrol* (14 hostiles on Hard, fewer on Easy and Normal).
   Red/orange nebula, a ringed gas giant and the wreck of orbital station *Erebus*. Waves of
   scouts, fighters and heavy gunships. Checkpoint at 45 s. Once the patrol is broken, the
   survivors retreat.
4. **Minefield**: *recover 5 data cores.* A green nebula around a poisonous world. Each core
   drifts inside a ring of proximity mines. Shoot a path, then fly into the core. Scouts
   harass you. Checkpoint at 3 cores.
5. **Final Escape**: a dark system with a volcanic planet and storm lightning in the nebula.
   The **KHARON-class dreadnought** warps in. It has three phases and five destructible weak points:
   - *Phase 1:* two turret batteries (aimed volleys, plasma fans).
   - *Phase 2:* missile battery and siege cannon (homing torpedoes, spiral streams, scout escorts).
   - *Phase 3:* the reactor core opens (expanding rings, core volleys, a telegraphed sweeping beam).

   Shielded weak points (shown with dashed cyan markers) only open up in their phase. Destroy the
   core, then fly through the hyperspace portal to win.

Game over offers **Retry from checkpoint**, **Restart campaign** or **Main menu**.

### Endless Run

Start it from the main menu. It's an endless runner through all five backdrops: gates,
barriers, fences, shards and mines, with hostiles joining from sector 2. Each sector lasts
70 seconds. Clearing one gives a bonus, then a hyperspace jump into the next, which is denser.
You have one life, and the HUD shows the distance flown.

**Obstacles you have to act on** arrive one at a time, each with a hint the first time:

| Arrives | Obstacle |
| --- | --- |
| Sector 1, ~10 s | **Blast door**: shoot its locks (1 lock early, up to 3 later) |
| Sector 1, ~28 s | **Moving barrier** |
| Sector 1, ~46 s | **Blockade ship**: destroy it to open the barrier (tougher and faster-firing later) |
| Sector 2, ~8 s | **Laser rotor** (2 blades, 3 blades and faster spin later) |

**Speed never stops climbing.** The cruise speed rises with total run time (not per sector)
from about 1100 m/s to a cap of about 2800 m/s, with a "VELOCITY UP" call-out every step. On
Normal it reaches roughly 1400 m/s after sector 1, 1900 after sector 2, 2300 after sector 3
and the cap during sector 5 (Easy climbs 25% slower, Hard 25% faster). The faster you go, the
harder the ship is to hold:

- the stick responds more slowly and the ship keeps sliding after you let go,
- turbulence pushes it around, so you keep correcting,
- the airframe buffets, the camera rumbles, the engine pitch climbs and the screen edges blur.

The HUD's speed readout turns orange, then red at the cap, and the **HANDLING** line reads
NOMINAL → LOOSE → TURBULENT → CRITICAL. Top lateral speed rises a little, so dodging is still
possible at full speed.

### Difficulty

Choose **Easy**, **Normal** (default) or **Hard** in Settings. Lower difficulties reduce the
damage you take, spawn fewer asteroids and enemies, slow enemy fire, and slowly repair the
hull once you've gone 4 seconds without being hit. Hard keeps the full tuning. The difficulty
also sets how quickly the Endless Run speed climbs.

---

## Features

- Procedural hard-surface player ship (lofted fuselage, wings, cockpit glass, cannons, engine
  nozzles, panel lines, nav lights), with engine flames, ion trails, recoil and muzzle flashes,
  banking and barrel rolls.
- Three enemy classes with state-machine AI, plus a multi-phase boss with destructible weak points.
- Five campaign missions (collect, obstacle course, combat, minefield salvage, boss) and an
  Endless Run whose speed climbs all run long while the handling loosens.
- Obstacle course: nav gates with streak bonuses, hexagon force-field barriers, sweeping laser
  fences, instanced shard trails, and proximity mines that set off chain reactions. Endless Run
  adds shoot-to-open blast doors, blockade ships, moving barriers and spinning laser rotors.
- Five procedural backdrops built from a 12 000-star celestial sphere with a galactic band, a nebula sky baked
  into a cube map, volumetric-looking nebula clouds, shader planets with atmospheres and rings,
  a distant asteroid belt, the station wreck, an enemy fleet, lightning storms and a hyperspace portal.
- Post-processing: HDR rendering, bloom, ACES tone mapping, colour grading, vignette, damage
  vignette, chromatic aberration, hyperspace zoom blur, film grain and fades.
- Synthesised audio: lasers, explosions, shield, power-ups, alarms, engine hum and adaptive music
  (ambient pads, combat sequencer, boss theme, victory fanfare).
- Military sci-fi HUD: status bars, score, objectives, timer, boss bar, crosshair with aim assist,
  target brackets, off-screen arrows, damage direction indicators, tactical radar, pop-ups and
  notifications.
- Three camera modes with smooth transitions, boost FOV and noise-based camera shake.
- Low / Medium / High quality presets, resolution scaling and volume settings, all persisted.

---

## Project structure

```text
void-escape/
├── index.html                 Canvas, HUD overlay canvas, UI root, loading screen
├── package.json
├── vite.config.js             Base path + optional-asset manifest
├── vercel.json                Vercel build settings
├── public/
│   ├── favicon.svg
│   └── assets/
│       ├── models/            optional: player-ship.glb
│       ├── textures/          (unused by default: all textures are procedural)
│       └── audio/             optional: soundtrack.ogg / soundtrack.mp3
└── src/
    ├── main.js                Entry point: fonts, CSS, WebGL check, loading screen
    ├── core/
    │   ├── Game.js            Main loop, state machine, event callbacks, aim assist
    │   ├── Renderer.js        WebGLRenderer + EffectComposer + cinematic shader
    │   ├── CameraController.js  Chase / cockpit / cinematic camera, shake
    │   ├── InputManager.js    Keyboard bindings
    │   └── Settings.js        Quality presets, persisted settings
    ├── entities/
    │   ├── Player.js          Flight model, weapons, shield, damage
    │   ├── Enemy.js           Scout / fighter / gunship AI + pooling
    │   ├── Boss.js            Dreadnought state machine and attack patterns
    │   ├── Asteroid.js        Procedural rocks, instanced field, distant belt
    │   ├── Projectile.js      Pooled, instanced lasers / bolts / orbs / torpedoes
    │   └── PowerUp.js         Power-ups and the data-core pickup
    ├── models/
    │   ├── PlayerShipModel.js Procedural player ship
    │   ├── EnemyModels.js     Procedural enemy ships
    │   ├── BossModel.js       Procedural dreadnought
    │   └── Materials.js       Shared PBR / emissive / shader materials
    ├── systems/
    │   ├── CollisionSystem.js Spatial hash + swept sphere tests
    │   ├── ParticleSystem.js  GPU point particles, explosions, shockwaves
    │   ├── LevelManager.js    Campaign missions, Endless Run, spawn schedules, transitions
    │   ├── CourseSystem.js    Gates, barriers, fences, shards, mines, blast doors, blockades, rotors
    │   ├── AudioManager.js    Procedural Web Audio sound and music
    │   └── ScoreManager.js    Score, multiplier, stats, high score
    ├── environment/
    │   ├── Environment.js     Level themes: sky, lights, fog, grading, set pieces
    │   ├── Starfield.js       Stars, streaming space dust, speed lines
    │   ├── Nebula.js          Baked nebula sky + environment map, nebula clouds
    │   ├── Planet.js          Shader planets, atmospheres, rings
    │   ├── Portal.js          Hyperspace portal and tunnel
    │   ├── Lightning.js       Midpoint-displacement lightning bolts
    │   └── Wreckage.js        Station wreck and distant capital ships
    ├── ui/
    │   ├── HUD.js             DOM HUD + Canvas2D overlay
    │   ├── Menu.js            All menu screens
    │   └── SoundBadge.js      "Sound off / muted" indicator
    ├── utils/
    │   ├── MathUtils.js       Damping, easing, RNG, noise, segment tests
    │   ├── GeometryUtils.js   Lofting, extrusion, lathe, merging, crease normals
    │   ├── TextureFactory.js  Canvas2D procedural textures
    │   └── ShaderChunks.js    GLSL simplex noise / fBm / hash
    └── styles/
        └── main.css           Interface styles
```

---

## Architecture

**Game loop.** [src/core/Game.js](src/core/Game.js) runs one `requestAnimationFrame` loop:
measure `dt` (clamped to 50 ms) → handle global input → update the active state → compose
post-processing values → update audio → render → clear one-frame input.
All motion is `velocity × dt` and all smoothing uses exponential damping
(`damp(current, target, λ, dt)` in [MathUtils.js](src/utils/MathUtils.js)), so the game
behaves the same at 30, 60 or 144 FPS.

**State machine.** `LOADING → MENU → PLAYING ⇄ PAUSED → GAME_OVER / VICTORY`. Pausing simply
stops calling the update functions, so movement, timers and spawns all freeze.

**Level flow.** [LevelManager.js](src/systems/LevelManager.js) gives each level its own small
state machine (`intro → play → clearing → complete → warp`, and for the final level
`approach → boss → bossDeath → portal → exit`). Every level has a mission type (`crystals`,
`gates`, `hostiles`, `cores`, `boss`) that decides its spawners and its completion check.
Content is data-driven: a timed event schedule (waves, drops, hints, warnings) plus continuous
spawners whose rates ramp up with progress. Endless Run reuses the same machinery, one sector
at a time.

**Obstacle course.** [CourseSystem.js](src/systems/CourseSystem.js) lays out course *segments*
(gate slalom, barrier, fence, shard trail, mine cluster, blast door, blockade, moving barrier,
laser rotor) with a distance-based generator. Each level passes its own weights and intensity;
Endless Run can also force a segment type to introduce it. Gates, barriers, doors, fences and
rotors are thin in Z, so they are resolved exactly in the frame they cross the ship's plane
(a rotor tests the ship's distance to each rotating blade line). Door locks and blockade ships
are laser targets for the collision system, aim assist and HUD; a closed door's armour stops
lasers. The barrier force field is a world-space hexagon shader, blast-door armour is a canvas
texture with an emissive hazard band, and all shards are drawn with one `InstancedMesh`.

**Speed and handling.** In Endless Run, `LevelManager.speedStress` (0 at the starting speed,
1 at the cap) feeds the player's steering response, drift and turbulence, the camera's rumble
and FOV, the engine sound and a light radial speed blur in the post-process.

**Events.** Entities report back through callbacks on the game object (`onEnemyDestroyed`,
`onPlayerDamaged`, `onBossPhaseChanged`…). Scoring, HUD messages, audio and camera reactions
therefore live in one place instead of being scattered across entity code.

**Object pooling.** Enemies, projectiles, asteroids, power-ups, particles and explosion lights
are allocated once and reused. Nothing is created or destroyed during gameplay, which avoids
garbage-collection pauses and shader recompiles.

**Rendering.** The scene is rendered to a half-float HDR target (with MSAA), passed through
`UnrealBloomPass`, then through a custom shader pass that does tone mapping, colour grading
and screen effects (see [Renderer.js](src/core/Renderer.js)).

---

## Computer Graphics concepts

Where each course topic is implemented:

| Concept | Where | How |
| --- | --- | --- |
| **3D modelling** | [PlayerShipModel.js](src/models/PlayerShipModel.js), [EnemyModels.js](src/models/EnemyModels.js), [BossModel.js](src/models/BossModel.js), [GeometryUtils.js](src/utils/GeometryUtils.js) | Ships are built from code: the fuselage is **lofted** through angular cross-sections, wings are **extruded** 2D outlines, engine nozzles are **lathed** (surfaces of revolution), parts are **mirrored** and **merged** into one geometry per material. Asteroids ([Asteroid.js](src/entities/Asteroid.js)) are subdivided icosahedra displaced by 3D noise plus craters. |
| **Translation** | [Player.js](src/entities/Player.js) `update()` | `position += velocity × dt`; the world scrolls towards the player along +Z at `worldSpeed`. |
| **Rotation** | [Player.js](src/entities/Player.js), [Enemy.js](src/entities/Enemy.js) | Euler rotations (order `YXZ`) for bank, pitch and yaw; quaternion slerp for camera orientation; quaternion spin for asteroids (axis-angle). |
| **Hierarchical transforms** | [CourseSystem.js](src/systems/CourseSystem.js), [Player.js](src/entities/Player.js) | Scene-graph parenting: each blast-door half is a child group whose origin is the seam, so opening the door is one translation per half; a laser rotor's blades hang off one spinning group, so a single rotation turns them all; the player's pivot carries bank and roll under the translating group. |
| **Scaling** | [Player.js](src/entities/Player.js) `updateVisuals()`, [ParticleSystem.js](src/systems/ParticleSystem.js) | Engine flames scale with boost; shockwave rings and particles scale over their lifetime; asteroid instances use non-uniform scale. |
| **Model / view / projection** | Vertex shaders in [Starfield.js](src/environment/Starfield.js), [ParticleSystem.js](src/systems/ParticleSystem.js) | `gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0)`; instance matrices (`InstancedMesh.setMatrixAt`) are composed from position / quaternion / scale (`Matrix4.compose`). |
| **Perspective projection** | [Game.js](src/core/Game.js), [CameraController.js](src/core/CameraController.js) | `PerspectiveCamera(fov, aspect, near 0.1, far 6000)`; FOV widens when boosting and during hyperspace. Particle size uses perspective division: `size × (viewportHeight / (2·tan(fov/2))) / depth`. |
| **Camera transforms** | [CameraController.js](src/core/CameraController.js) | Look-at matrices (`Matrix4.lookAt`) for chase, cockpit and cinematic modes; damped position + quaternion slerp; noise-based "trauma" shake. |
| **World → screen projection** | [HUD.js](src/ui/HUD.js) `project()` | World point × view matrix × projection matrix → NDC → pixels, used for the crosshair, target brackets and pop-ups. |
| **Lighting and shading** | [Environment.js](src/environment/Environment.js), [Materials.js](src/models/Materials.js), [Planet.js](src/environment/Planet.js) | Directional sun, coloured fill light, hemisphere light, pooled point lights for explosions; PBR `MeshStandardMaterial` (metalness / roughness); **image-based lighting** from a PMREM-filtered environment map; custom planet shaders with Lambert terms, day/night terminator, Fresnel atmosphere rim and specular ocean glint. |
| **Texture mapping** | [TextureFactory.js](src/utils/TextureFactory.js) | Procedural Canvas2D textures: hull albedo, roughness and **normal maps** (height field → central differences), window emissive maps, solar panels, rock textures; UV scaling and anisotropic filtering. |
| **Procedural generation** | [MathUtils.js](src/utils/MathUtils.js), [ShaderChunks.js](src/utils/ShaderChunks.js), [Nebula.js](src/environment/Nebula.js) | Seeded RNG (mulberry32), simplex noise, fBm and ridged noise on the CPU; GLSL simplex / fBm with **domain warping** for nebulae; midpoint displacement for lightning ([Lightning.js](src/environment/Lightning.js)). |
| **Render-to-texture** | [Nebula.js](src/environment/Nebula.js) | The nebula sky is rendered once into a cube map with a `CubeCamera`; the cloud atlas is baked into a render target. |
| **Collision detection** | [CollisionSystem.js](src/systems/CollisionSystem.js) | Broad phase: **uniform-grid spatial hash**. Narrow phase: bounding spheres; projectiles use **swept segment–sphere tests** (no tunnelling); the player uses several compound spheres, or one sphere while the shield is up. Thin course obstacles (gates, barriers, blast doors, fences, rotors) are resolved in the frame they cross the ship's plane; a laser rotor uses the **point-to-line distance** from the ship to each rotating blade. |
| **Animation** | Throughout | Frame-rate-independent damping, easing curves (barrel roll), state-machine AI, shader time uniforms (flames, shields, vortex), GPU-animated dust (`mod()` wrap in the vertex shader). |
| **Particle systems** | [ParticleSystem.js](src/systems/ParticleSystem.js) | Ring-buffer pools rendered as `THREE.Points` with per-particle size / colour / alpha attributes; explosions, sparks, trails, smoke, shockwaves. |
| **Transparency and blending** | Particles, shields, nebula, portal | Additive blending for light-emitting effects, normal alpha blending for smoke, `depthWrite: false` for transparent layers, `renderOrder` to control draw order. |
| **Depth testing** | Materials | Opaque geometry writes depth; transparent effects test against depth without writing it; the hyperspace tunnel disables depth testing to draw as an overlay. |
| **Fog / depth cueing** | [Environment.js](src/environment/Environment.js) | Linear `THREE.Fog` per theme fades asteroids in as they approach from the distance. |
| **Instancing** | [Asteroid.js](src/entities/Asteroid.js), [Projectile.js](src/entities/Projectile.js) | `InstancedMesh` draws hundreds of rocks or bolts in one draw call; per-instance colour for hit flashes. |
| **2D HUD rendering** | [HUD.js](src/ui/HUD.js), [main.css](src/styles/main.css) | DOM/CSS panels plus a Canvas2D overlay redrawn every frame (radar, brackets, indicators). |
| **Post-processing** | [Renderer.js](src/core/Renderer.js) | HDR render target → bloom → custom full-screen shader: ACES tone mapping, sRGB encoding, saturation / contrast / tint, vignette, damage vignette, chromatic aberration, radial zoom blur, grain, fades. |

---

## Replacing assets

The game needs no asset files. To use your own:

### Custom player ship (GLB)

1. Export your model as **glTF binary** and save it as `public/assets/models/player-ship.glb`.
2. Restart `npm run dev` (the asset list is checked when Vite starts, see
   [vite.config.js](vite.config.js)).

The model is centred, scaled so that its longest side is 5.4 units, and rotated 180° (glTF models
face +Z; the ship flies towards −Z). Adjust `CUSTOM_MODEL_CONFIG` in
[Player.js](src/entities/Player.js) if your model needs a different rotation, size or offset.
If the file is missing or fails to load, the procedural ship is used.

### Soundtrack

Place a licensed track at `public/assets/audio/soundtrack.ogg` (or `.mp3`) and restart the dev
server. It replaces the procedural music and plays in a loop.

> Only use assets you have the rights to distribute.

---

## Performance and quality settings

Settings → **Graphics quality**:

| Preset | Pixel ratio cap | MSAA | Bloom | Particles | Stars |
| --- | --- | --- | --- | --- | --- |
| Low | 1.0 | off | off | 2 500 | 3 500 |
| Medium | 1.25 | 2× | on | 5 000 | 7 000 |
| High | 1.75 | 4× | on | 9 000 | 12 000 |

A default is chosen from the CPU core count, and the **resolution scale** slider (50–100 %)
helps on weak GPUs. The quality switch takes effect immediately.

Optimisations used:

- `InstancedMesh` for asteroids and projectiles, merged geometries for ships and set pieces
- object pools for every gameplay object, including particles and explosion lights
- a fixed light count, plus shaders compiled during loading (`renderer.compileAsync`)
- an expensive sky shader rendered once per level into a cube map
- the spatial hash for collisions, and a `dt` clamp

---

## Deployment

### Vercel

The repository includes [vercel.json](vercel.json). Either import the repository on
vercel.com (framework: **Vite**, build: `npm run build`, output: `dist`), or deploy from the CLI:

```bash
npm i -g vercel
vercel        # preview deployment
vercel --prod # production deployment
```

### GitHub Pages

`vite.config.js` uses `base: './'` (relative paths), so `dist/` can be served from any
sub-folder, including `https://<user>.github.io/<repo>/`.

1. `npm run build`
2. Publish the `dist/` folder, e.g. with the `gh-pages` package (`npx gh-pages -d dist`)
   or a GitHub Actions workflow that uploads `dist/` with `actions/upload-pages-artifact`.

---

## Debug options

URL parameters (useful while developing or grading):

| Parameter | Effect |
| --- | --- |
| `?level=2` | Skip the menu and start directly at level 1–5 |
| `?endless` | Skip the menu and start an Endless Run |
| `?god` | The player takes no damage |

In development (`npm run dev`) the game object is available in the browser console as
`window.__VOID_ESCAPE__`. Settings → **Show FPS counter** displays FPS and draw calls.

---

## Browser support

Requires **WebGL 2**. Tested on Chromium-based browsers (Chrome / Edge) on Windows. Audio starts
after the first key press or click, because browsers block sound until the user interacts with
the page.

**No sound?** While the game is silent, a small badge at the bottom of the screen says why:

| Badge                                | Cause                                          | Fix                                     |
| ------------------------------------ | ---------------------------------------------- | --------------------------------------- |
| `SOUND OFF · CLICK OR PRESS ANY KEY` | The browser has not allowed audio yet          | Click the page or press any key         |
| `SOUND MUTED · PRESS M OR CLICK`     | Muted with **M** or in Settings (it is saved)  | Press **M** or click the badge          |
| `MASTER VOLUME 0 · CLICK TO RESTORE` | The master volume slider is at 0 (it is saved) | Click the badge or raise it in Settings |

If no badge is shown and you still hear nothing, check that the browser tab isn't muted
(right-click the tab), that the site is allowed to play sound, and your system output device and
volume. Some embedded previews, such as an editor's built-in browser, don't play audio. Open
the game in a normal Chrome or Edge window.

---

## Credits

- Engine: [Three.js](https://threejs.org) · Build tool: [Vite](https://vitejs.dev)
- Fonts: Orbitron, Rajdhani and Share Tech Mono (SIL Open Font License, via Fontsource)
- All 3D models, textures, sound effects and music are generated procedurally by the game's
  own code.
