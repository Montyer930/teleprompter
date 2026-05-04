export class Hotkeys extends EventTarget {
  constructor() {
    super();
    this.spaceDown = false;
    this.pttEnabled = false;

    window.addEventListener('keydown', (event) => this.onKeyDown(event));
    window.addEventListener('keyup', (event) => this.onKeyUp(event));
  }

  setPttEnabled(enabled) {
    this.pttEnabled = enabled;
    if (!enabled) {
      this.spaceDown = false;
    }
  }

  onKeyDown(event) {
    if (event.ctrlKey && event.shiftKey && event.code === 'KeyL') {
      event.preventDefault();
      this.dispatchEvent(new Event('toggle-listen'));
      return;
    }

    if (event.ctrlKey && event.shiftKey && event.code === 'KeyP') {
      event.preventDefault();
      this.dispatchEvent(new Event('toggle-ptt'));
      return;
    }

    if (event.ctrlKey && event.shiftKey && event.code === 'KeyC') {
      event.preventDefault();
      this.dispatchEvent(new Event('clear-overlay'));
      return;
    }

    if (event.code === 'Space' && this.pttEnabled && !event.repeat) {
      event.preventDefault();
      if (!this.spaceDown) {
        this.spaceDown = true;
        this.dispatchEvent(
          new CustomEvent('ptt-hold', {
            detail: { pressed: true },
          }),
        );
      }
    }
  }

  onKeyUp(event) {
    if (event.code === 'Space' && this.pttEnabled) {
      event.preventDefault();

      if (this.spaceDown) {
        this.spaceDown = false;
        this.dispatchEvent(
          new CustomEvent('ptt-hold', {
            detail: { pressed: false },
          }),
        );
      }
    }
  }
}
