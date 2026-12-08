import { useCallback, useRef, useState } from 'react';
import Button from './Button';
import useContentFullscreen, {
  FullscreenContext,
  usePanelFullscreen,
} from '../../hooks/useContentFullscreen';

/**
 * The dock at the bottom of a page (Resources, Nodes, Helm, Access Control):
 * logs, terminals, YAML and events open here as tabs.
 *
 * It spans the full width of the page. A details drawer on the page ends where
 * the dock begins (the page puts the list and the drawer in one box above it:
 * `.rv-main`), so neither covers the other.
 *
 * Height: the top edge is a handle. Drag it, or focus it and use ↑ / ↓ (Shift
 * for bigger steps, Home / End for the largest / smallest); double-click or
 * Enter goes back to the default. The height is remembered for the next time.
 *
 * Full screen: the whole dock — tab strip first, then the active tab — covers
 * the content area while the sidebar and top bar stay visible. The viewers
 * inside (logs, YAML, terminal) toggle the same state from their own toolbars
 * (usePanelFullscreen).
 *
 *   <BottomPanel as="section" aria-label="…">
 *     <div className="bottom-panel-tabs">… <PanelFullscreenToggle label="logs" /> <Button … close /></div>
 *     <div className="bottom-panel-content">…</div>
 *   </BottomPanel>
 */
export const DOCK_HEIGHT_KEY = 'k8board.dock.height';
export const DOCK_MIN = 160; // px: a tab strip, a toolbar and a few lines
const PAGE_MIN = 150; // px left for the page above the dock
const STEP = 24;

function savedHeight() {
  try {
    const n = Number(localStorage.getItem(DOCK_HEIGHT_KEY));
    return Number.isFinite(n) && n >= DOCK_MIN ? Math.round(n) : null;
  } catch {
    return null;
  }
}
function remember(height) {
  try {
    if (height == null) localStorage.removeItem(DOCK_HEIGHT_KEY);
    else localStorage.setItem(DOCK_HEIGHT_KEY, String(height));
  } catch {
    /* private mode: the height lasts as long as the page */
  }
}

export default function BottomPanel({
  as: Tag = 'div',
  className = '',
  children,
  ...rest
}) {
  const fs = useContentFullscreen();
  const ref = useRef(null);
  const drag = useRef(null); // { y, height } where a drag started
  const [height, setHeight] = useState(savedHeight); // px, or null: the default share of the page
  const [resizing, setResizing] = useState(false);

  // The tallest the dock may be: the page keeps PAGE_MIN above it.
  const tallest = useCallback(() => {
    const page = ref.current?.parentElement;
    const room = page?.clientHeight || window.innerHeight || 0;
    return Math.max(DOCK_MIN, room - PAGE_MIN);
  }, []);
  const fit = useCallback((h) => Math.round(Math.min(Math.max(h, DOCK_MIN), tallest())), [tallest]);
  const current = () => Math.round(ref.current?.offsetHeight || height || DOCK_MIN);
  const set = (h) => {
    setHeight(h);
    remember(h);
  };

  const onPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    drag.current = { y: e.clientY, height: current() };
    // Every move goes to the handle, also over a terminal or the logs.
    try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* not a captured pointer */ }
    setResizing(true);
  };
  const onPointerMove = (e) => {
    if (!drag.current) return;
    setHeight(fit(drag.current.height + (drag.current.y - e.clientY)));
  };
  const onPointerEnd = (e) => {
    if (!drag.current) return;
    const h = fit(drag.current.height + (drag.current.y - e.clientY));
    drag.current = null;
    try { e.currentTarget.releasePointerCapture?.(e.pointerId); } catch { /* already released */ }
    setResizing(false);
    set(h);
  };
  const onKeyDown = (e) => {
    const step = e.shiftKey ? STEP * 4 : STEP;
    let next;
    if (e.key === 'ArrowUp') next = fit(current() + step);
    else if (e.key === 'ArrowDown') next = fit(current() - step);
    else if (e.key === 'Home') next = tallest();
    else if (e.key === 'End') next = DOCK_MIN;
    else if (e.key === 'Enter') next = null;
    else return;
    e.preventDefault();
    set(next);
  };

  const style = fs.on ? fs.style : height != null ? { ...rest.style, height: `${height}px` } : rest.style;
  return (
    <FullscreenContext.Provider value={fs}>
      <Tag
        {...rest}
        ref={ref}
        className={`bottom-panel${fs.on ? ' is-fullscreen' : ''}${resizing ? ' is-resizing' : ''}${className ? ` ${className}` : ''}`}
        style={style}
      >
        {!fs.on && (
          <div
            className="bottom-panel-resize"
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize panel"
            aria-valuemin={DOCK_MIN}
            aria-valuenow={height ?? undefined}
            tabIndex={0}
            title="Drag to resize · double-click to reset"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onDoubleClick={() => set(null)}
            onKeyDown={onKeyDown}
          />
        )}
        {children}
      </Tag>
    </FullscreenContext.Provider>
  );
}

/** Maximize / minimize button for the tab strip, next to its close button. */
export function PanelFullscreenToggle({ label = 'panel' }) {
  const fs = usePanelFullscreen();
  return (
    <Button
      variant="ghost"
      size="sm"
      iconOnly
      icon={fs.on ? 'minimize' : 'maximize'}
      ariaLabel={fs.on ? `Minimize ${label} (exit full screen)` : `Show ${label} full screen`}
      title={fs.on ? 'Minimize (Esc)' : 'Full screen'}
      className="bottom-panel-toggle"
      onClick={fs.toggle}
    />
  );
}
