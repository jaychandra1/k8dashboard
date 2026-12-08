// The dock (ui/BottomPanel): full width, never beside a drawer, and its top
// edge resizes it — by mouse, by keyboard, remembered for next time.
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BottomPanel, { PanelFullscreenToggle, DOCK_HEIGHT_KEY, DOCK_MIN } from './BottomPanel';

const dock = (props) => render(
  <div className="resource-viewer">
    <BottomPanel aria-label="Panels" {...props}>
      <div className="bottom-panel-tabs"><PanelFullscreenToggle /></div>
      <div className="bottom-panel-content">logs</div>
    </BottomPanel>
  </div>,
);
const panel = (c) => c.querySelector('.bottom-panel');

describe('the dock', () => {
  beforeEach(() => { localStorage.clear(); });

  it('spans the page: no "beside the drawer" mode, and its default height comes from the stylesheet', () => {
    const { container } = dock();
    expect(panel(container)).toHaveClass('bottom-panel');
    expect(panel(container)).not.toHaveClass('beside-drawer');
    expect(panel(container).style.height).toBe('');
    // The handle is first, on the top edge, and says what it is.
    const handle = screen.getByRole('separator', { name: 'Resize panel' });
    expect(panel(container).firstElementChild).toBe(handle);
    expect(handle).toHaveAttribute('aria-orientation', 'horizontal');
    expect(handle).toHaveAttribute('tabindex', '0');
    expect(handle).toHaveAttribute('aria-valuemin', String(DOCK_MIN));
  });

  it('keyboard: ↑ / ↓ resize (Shift for bigger steps), Home / End the limits, Enter back to the default — and it is remembered', () => {
    const { container } = dock();
    const handle = screen.getByRole('separator', { name: 'Resize panel' });
    // (No layout here: the dock starts from its smallest height.)
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(panel(container).style.height).toBe(`${DOCK_MIN + 24}px`);
    expect(localStorage.getItem(DOCK_HEIGHT_KEY)).toBe(String(DOCK_MIN + 24));
    expect(handle).toHaveAttribute('aria-valuenow', String(DOCK_MIN + 24));
    fireEvent.keyDown(handle, { key: 'ArrowUp', shiftKey: true });
    expect(panel(container).style.height).toBe(`${DOCK_MIN + 24 + 96}px`);
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    expect(panel(container).style.height).toBe(`${DOCK_MIN + 96}px`);
    // Never smaller than the smallest, never so tall that the page above is gone.
    fireEvent.keyDown(handle, { key: 'End' });
    expect(panel(container).style.height).toBe(`${DOCK_MIN}px`);
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    expect(panel(container).style.height).toBe(`${DOCK_MIN}px`);
    fireEvent.keyDown(handle, { key: 'Home' });
    expect(panel(container).style.height).toBe(`${window.innerHeight - 150}px`);
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(panel(container).style.height).toBe(`${window.innerHeight - 150}px`);
    // Back to the default: nothing set, nothing kept.
    fireEvent.keyDown(handle, { key: 'Enter' });
    expect(panel(container).style.height).toBe('');
    expect(localStorage.getItem(DOCK_HEIGHT_KEY)).toBeNull();
    // Other keys are not its business.
    fireEvent.keyDown(handle, { key: 'a' });
    expect(panel(container).style.height).toBe('');
  });

  it('dragging the top edge up makes it taller; the height is kept when the drag ends; double-click resets', () => {
    const { container } = dock();
    const handle = screen.getByRole('separator', { name: 'Resize panel' });
    fireEvent.pointerDown(handle, { button: 0, clientY: 500, pointerId: 1 });
    expect(panel(container)).toHaveClass('is-resizing');
    fireEvent.pointerMove(handle, { clientY: 440, pointerId: 1 });
    expect(panel(container).style.height).toBe(`${DOCK_MIN + 60}px`);
    // Not kept until the drag ends.
    expect(localStorage.getItem(DOCK_HEIGHT_KEY)).toBeNull();
    fireEvent.pointerUp(handle, { clientY: 420, pointerId: 1 });
    expect(panel(container)).not.toHaveClass('is-resizing');
    expect(panel(container).style.height).toBe(`${DOCK_MIN + 80}px`);
    expect(localStorage.getItem(DOCK_HEIGHT_KEY)).toBe(String(DOCK_MIN + 80));
    // A move without a drag does nothing.
    fireEvent.pointerMove(handle, { clientY: 100, pointerId: 1 });
    expect(panel(container).style.height).toBe(`${DOCK_MIN + 80}px`);
    fireEvent.doubleClick(handle);
    expect(panel(container).style.height).toBe('');
    expect(localStorage.getItem(DOCK_HEIGHT_KEY)).toBeNull();
  });

  it('opens at the height it was left at; a value that is not a height is ignored', () => {
    localStorage.setItem(DOCK_HEIGHT_KEY, '312');
    const first = dock();
    expect(panel(first.container).style.height).toBe('312px');
    first.unmount();
    for (const junk of ['abc', '12', '-400', '', 'NaN']) {
      localStorage.setItem(DOCK_HEIGHT_KEY, junk);
      const { container, unmount } = dock();
      expect(panel(container).style.height, junk).toBe('');
      unmount();
    }
  });

  it('full screen has no resize handle and no fixed height; back from it the height returns', async () => {
    localStorage.setItem(DOCK_HEIGHT_KEY, '300');
    const user = userEvent.setup();
    const { container } = dock();
    await user.click(screen.getByRole('button', { name: 'Show panel full screen' }));
    expect(panel(container)).toHaveClass('is-fullscreen');
    expect(screen.queryByRole('separator', { name: 'Resize panel' })).toBeNull();
    expect(panel(container).style.height).not.toBe('300px');
    await user.click(screen.getByRole('button', { name: 'Minimize panel (exit full screen)' }));
    expect(panel(container).style.height).toBe('300px');
    expect(screen.getByRole('separator', { name: 'Resize panel' })).toBeInTheDocument();
  });
});
