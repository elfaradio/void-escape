/**
 * Sound status badge.
 *
 * A small pill at the bottom of the screen that only appears when the game is
 * silent, and says why: the browser is still waiting for a click / key press
 * before it allows audio (autoplay policy), sound is muted, or the master
 * volume is at zero. Clicking it fixes the cause where it can.
 */

const MESSAGES = {
  off: 'SOUND OFF · CLICK OR PRESS ANY KEY',
  muted: 'SOUND MUTED · PRESS M OR CLICK',
  zero: 'MASTER VOLUME 0 · CLICK TO RESTORE',
};

export class SoundBadge {
  /**
   * @param {import('../systems/AudioManager.js').AudioManager} audio
   * @param {import('../core/Settings.js').Settings} settings
   * @param {HTMLElement} root
   */
  constructor(audio, settings, root) {
    this.audio = audio;
    this.settings = settings;
    this.status = null;

    this.el = document.createElement('button');
    this.el.type = 'button';
    this.el.className = 'sound-badge';
    this.el.tabIndex = -1;
    this.el.hidden = true;
    this.el.innerHTML = '<i></i><span></span>';
    this.label = this.el.querySelector('span');
    this.el.addEventListener('click', () => this._fix());
    root.appendChild(this.el);
  }

  _fix() {
    this.audio.unlock();
    if (this.settings.get('muted')) this.settings.set('muted', false);
    else if (this.settings.get('masterVolume') <= 0.001) this.settings.set('masterVolume', 0.8);
    this.audio.playUIClick();
  }

  update() {
    const status = this.audio.status;
    if (status === this.status) return;
    this.status = status;
    const text = MESSAGES[status];
    this.el.hidden = !text;
    if (!text) return;
    this.el.dataset.status = status;
    this.label.textContent = text;
  }
}
