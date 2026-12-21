export interface SlotDragSwapOptions {
  /** Hold duration in milliseconds before entering drag-swap mode. Default: 220ms. */
  holdMs?: number;
  /** CSS selector for child controls that should keep normal click behavior (e.g. upgrade/sell buttons). */
  ignoreSelector?: string;
  /** Called when the user drops a long-pressed slot onto another swappable slot. */
  onSwap: (fromIndex: number, toIndex: number) => void;
}

/**
 * Enables left-click long-press drag-and-swap across `[data-swap-slot="<idx>"]` children
 * inside a skill slot strip (without interfering with quick clicks or nested action buttons).
 */
export function attachLongPressSlotSwap(
  container: HTMLElement,
  options: SlotDragSwapOptions,
): () => void {
  const holdMs = options.holdMs ?? 220;
  const ignoreSelector = options.ignoreSelector ?? '.shop-tiny-btn';

  let holdTimer: number | null = null;
  let dragging = false;
  let suppressNextClickUntil = 0;

  let sourceEl: HTMLElement | null = null;
  let sourceIdx = -1;
  let hoveredEl: HTMLElement | null = null;
  let hoveredIdx: number | null = null;
  let ghostEl: HTMLElement | null = null;
  let ghostOffsetX = 0;
  let ghostOffsetY = 0;
  let lastClientX = 0;
  let lastClientY = 0;

  const findSlotAtPoint = (clientX: number, clientY: number): { el: HTMLElement; idx: number } | null => {
    const slots = container.querySelectorAll<HTMLElement>('[data-swap-slot]');
    for (const el of slots) {
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        const idx = Number(el.dataset.swapSlot);
        if (!Number.isNaN(idx)) {
          return { el, idx };
        }
      }
    }
    return null;
  };

  const updateHoverTarget = (clientX: number, clientY: number): void => {
    const hit = findSlotAtPoint(clientX, clientY);
    const nextEl = hit && hit.idx !== sourceIdx ? hit.el : null;
    const nextIdx = hit && hit.idx !== sourceIdx ? hit.idx : null;

    if (hoveredEl !== nextEl) {
      hoveredEl?.classList.remove('slot-drag-target');
      hoveredEl = nextEl;
      hoveredEl?.classList.add('slot-drag-target');
    }
    hoveredIdx = nextIdx;
  };

  const updateGhostPos = (clientX: number, clientY: number): void => {
    if (!ghostEl) return;
    ghostEl.style.left = `${clientX - ghostOffsetX}px`;
    ghostEl.style.top = `${clientY - ghostOffsetY}px`;
  };

  const cleanup = (): void => {
    if (holdTimer !== null) {
      window.clearTimeout(holdTimer);
      holdTimer = null;
    }
    sourceEl?.classList.remove('slot-hold-arming', 'slot-drag-source');
    hoveredEl?.classList.remove('slot-drag-target');
    if (ghostEl) {
      ghostEl.remove();
      ghostEl = null;
    }
    document.body.classList.remove('slot-dragging-active');
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    window.removeEventListener('blur', onPointerCancel);
    sourceEl = null;
    sourceIdx = -1;
    hoveredEl = null;
    hoveredIdx = null;
    dragging = false;
  };

  const enterDragMode = (): void => {
    if (!sourceEl) return;
    dragging = true;
    sourceEl.classList.remove('slot-hold-arming');
    sourceEl.classList.add('slot-drag-source');
    document.body.classList.add('slot-dragging-active');

    const rect = sourceEl.getBoundingClientRect();
    ghostOffsetX = rect.width * 0.5;
    ghostOffsetY = rect.height * 0.5;

    const clone = sourceEl.cloneNode(true) as HTMLElement;
    clone.classList.remove('slot-drag-source', 'slot-hold-arming');
    clone.classList.add('slot-drag-ghost');
    clone.style.width = `${rect.width}px`;
    clone.style.height = `${rect.height}px`;
    document.body.appendChild(clone);
    ghostEl = clone;

    updateGhostPos(lastClientX, lastClientY);
    updateHoverTarget(lastClientX, lastClientY);
  };

  const onPointerMove = (e: PointerEvent): void => {
    lastClientX = e.clientX;
    lastClientY = e.clientY;
    if (!dragging) return;
    updateGhostPos(e.clientX, e.clientY);
    updateHoverTarget(e.clientX, e.clientY);
  };

  const onPointerUp = (e: PointerEvent): void => {
    const wasDragging = dragging;
    const fromIdx = sourceIdx;
    if (wasDragging) {
      updateHoverTarget(e.clientX, e.clientY);
    }
    const toIdx = hoveredIdx;
    cleanup();

    if (wasDragging) {
      suppressNextClickUntil = performance.now() + 200;
      if (toIdx !== null && fromIdx >= 0 && toIdx !== fromIdx) {
        options.onSwap(fromIdx, toIdx);
      }
    }
  };

  const onPointerCancel = (): void => {
    if (dragging) {
      suppressNextClickUntil = performance.now() + 200;
    }
    cleanup();
  };

  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return; // Left mouse button only
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (ignoreSelector && target.closest(ignoreSelector)) return;

    const slotEl = target.closest<HTMLElement>('[data-swap-slot]');
    if (!slotEl || !container.contains(slotEl)) return;

    const idx = Number(slotEl.dataset.swapSlot);
    if (Number.isNaN(idx)) return;

    cleanup();
    sourceEl = slotEl;
    sourceIdx = idx;
    lastClientX = e.clientX;
    lastClientY = e.clientY;
    sourceEl.classList.add('slot-hold-arming');

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('blur', onPointerCancel);

    holdTimer = window.setTimeout(() => {
      holdTimer = null;
      enterDragMode();
    }, holdMs);
  };

  const onClickCapture = (e: MouseEvent): void => {
    if (performance.now() <= suppressNextClickUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  container.addEventListener('pointerdown', onPointerDown);
  container.addEventListener('click', onClickCapture, true);

  return () => {
    cleanup();
    container.removeEventListener('pointerdown', onPointerDown);
    container.removeEventListener('click', onClickCapture, true);
  };
}
