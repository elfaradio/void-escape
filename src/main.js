/**
 * VOID ESCAPE — entry point
 * ---------------------------------------------------------------------------
 * Loads fonts and styles, checks for WebGL 2, builds the game while updating
 * the loading screen, then starts the main loop.
 */
import '@fontsource/orbitron/500.css';
import '@fontsource/orbitron/700.css';
import '@fontsource/orbitron/900.css';
import '@fontsource/rajdhani/500.css';
import '@fontsource/rajdhani/600.css';
import '@fontsource/rajdhani/700.css';
import '@fontsource/share-tech-mono/400.css';
import './styles/main.css';
import { Game } from './core/Game.js';

const loading = document.getElementById('loading-screen');
const status = document.getElementById('loading-status');
const bar = document.getElementById('loading-bar-fill');

function setProgress(p, label) {
  bar.style.transform = `scaleX(${p})`;
  if (label) status.textContent = label.toUpperCase();
}

function fail(message, err) {
  if (err) console.error(err);
  loading.classList.add('is-error');
  status.textContent = message;
  bar.style.transform = 'scaleX(0)';
}

function hasWebGL2() {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

async function boot() {
  if (!hasWebGL2()) {
    fail('WEBGL 2 IS NOT AVAILABLE — PLEASE USE AN UP-TO-DATE BROWSER WITH HARDWARE ACCELERATION ENABLED');
    return;
  }
  const game = new Game({
    canvas: document.getElementById('game-canvas'),
    overlay: document.getElementById('hud-overlay'),
    uiRoot: document.getElementById('ui-root'),
  });
  try {
    if (document.fonts?.ready) await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1500))]);
    await game.init(setProgress);
  } catch (err) {
    fail('FLIGHT SYSTEMS FAILED TO START — SEE THE BROWSER CONSOLE FOR DETAILS', err);
    return;
  }
  loading.classList.add('is-done');
  setTimeout(() => loading.remove(), 900);
  game.start();
}

boot();
