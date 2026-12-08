import { DOCUMENT } from '@angular/common';
import { afterNextRender, DestroyRef, Directive, ElementRef, inject, input, NgZone } from '@angular/core';

export type PanButton = 0 | 2;

@Directive({ selector: '[aidaDragPan]' })
export class DragPanDirective {
  /** Mouse button that pans: 0 = left, 2 = right */
  readonly aidaDragPanButton = input<PanButton>(2);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly doc = inject(DOCUMENT);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);

  private readonly threshold = 4; // pixels of movement before it counts as a drag
  private readonly ignoreSelector = 'a, button, input, select, textarea, label, [draggable="true"], .p-organizationchart-node';

  private active = false;
  private moved = false;
  private pointerId = -1;
  private startX = 0;
  private startY = 0;
  private lastX = 0;
  private lastY = 0;

  constructor() {
    afterNextRender(() => {
      this.zone.runOutsideAngular(() => {
        const listeners: [string, EventListener][] = [
          ['pointerdown', this.onDown as EventListener],
          ['pointermove', this.onMove as EventListener],
          ['pointerup', this.onUp as EventListener],
          ['pointercancel', this.onUp as EventListener],
          ['contextmenu', this.onContextMenu],
        ];
        listeners.forEach(([type, fn]) => this.host.addEventListener(type, fn));
        this.destroyRef.onDestroy(() => {
          listeners.forEach(([type, fn]) => this.host.removeEventListener(type, fn));
          this.setDragStyles();
        });
      });
    });
  }

  private onDown = (event: PointerEvent): void => {
    const button = this.aidaDragPanButton();
    if (event.pointerType !== 'mouse' || event.button !== button) return;
    if (button === 0 && (event.target as Element).closest(this.ignoreSelector)) return;

    this.active = true;
    this.moved = false;
    this.pointerId = event.pointerId;
    this.startX = this.lastX = event.clientX;
    this.startY = this.lastY = event.clientY;
    this.setDragStyles(false, true);
  };

  private onMove = (event: PointerEvent): void => {
    if (!this.active) return;

    if (!this.moved) {
      const dist = Math.hypot(event.clientX - this.startX, event.clientY - this.startY);
      if (dist < this.threshold) return;
      this.moved = true;
      this.host.setPointerCapture(this.pointerId);
      this.doc.getSelection()?.removeAllRanges();
      this.setDragStyles(true);
    }

    this.host.scrollBy({
      left: this.lastX - event.clientX,
      top: this.lastY - event.clientY,
      behavior: 'instant',
    });
    this.lastX = event.clientX;
    this.lastY = event.clientY;
  };

  private onUp = (event: PointerEvent): void => {
    if (!this.active) return;
    this.active = false;
    if (this.host.hasPointerCapture(event.pointerId)) this.host.releasePointerCapture(event.pointerId);
    this.setDragStyles();
  };

  /* Only block context menu's if the right-click turns into a drag */
  private onContextMenu = (event: Event): void => {
    if (this.aidaDragPanButton() === 2 && this.moved) event.preventDefault();
  };

  private setDragStyles(moved?: boolean, active?: boolean): void {
    const style = this.doc.documentElement.style;
    style.cursor = moved ? 'grabbing' : active ? 'grab' : '';
    style.userSelect = moved ? 'none' : '';
  }
}
