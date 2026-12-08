// A resource's details drawer and the dock (logs, terminal, YAML, events):
// the dock spans the page with the drawer above it, every drawer action opens
// a dock tab — Events too — and working in the dock keeps the drawer open.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor, fireEvent, act } from '@testing-library/react';
import { renderHook } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ResourceViewer from './ResourceViewer';
import { ToastProvider } from './Toast';
import useClickOutside from '../hooks/useClickOutside';
import { eventsLink, eventsNsLink, navigateVia, hrefFor } from './resources/links';

vi.mock('../lib/api', async (orig) => {
  const actual = await orig();
  return { ...actual, getJson: vi.fn(), postJson: vi.fn(async () => ({ success: true })), del: vi.fn(async () => ({ success: true })) };
});
// The viewers have their own tests; here only that the right one opens.
vi.mock('./LogsViewer', () => ({ default: (p) => <div data-testid="logs">logs of {p.pod}</div> }));
vi.mock('./DeploymentLogs', () => ({ default: (p) => <div data-testid="logs">logs of {p.name}</div> }));
vi.mock('./YamlViewer', () => ({ default: (p) => <div data-testid="yaml">yaml of {p.name}</div> }));
vi.mock('./TerminalViewer', () => ({ default: (p) => <div data-testid="terminal">terminal in {p.pod}</div> }));
import { getJson } from '../lib/api';

const web = { name: 'web', namespace: 'shop', status: 'Running', replicas: 2, createdAt: '2024-01-01T00:00:00Z' };
const api = { name: 'api', namespace: 'shop', status: 'Running', replicas: 1, createdAt: '2024-01-02T00:00:00Z' };
const EVENT = { message: 'Scaled up replica set web-7f9c to 2', namespace: 'shop', type: 'Normal', reason: 'ScalingReplicaSet', involvedObject: 'Deployment/web', count: 1, age: 120 };

function mockApi() {
  getJson.mockImplementation(async (url) => {
    if (url.startsWith('/api/events/')) return { events: [EVENT], pagination: { page: 1, limit: 100, total: 1, pages: 1 }, unfiltered: 40 };
    if (url.startsWith('/api/resource/')) return { kind: 'Deployment', metadata: { name: 'web', namespace: 'shop' }, spec: {}, status: {} };
    return { metrics: {} };
  });
}

function viewer(props = {}) {
  const onSelectResource = vi.fn();
  const onNavigate = { toNamespace: vi.fn(), toNode: vi.fn(), toResource: vi.fn(), toPods: vi.fn(), toEvents: vi.fn() };
  const utils = render(
    <ToastProvider>
      <ResourceViewer
        resourceType="deployment"
        resources={[web, api]}
        namespaces={['shop']}
        selectedNamespaces={['shop']}
        onNamespaceChange={() => {}}
        onSelectResource={onSelectResource}
        onNavigate={onNavigate}
        onAction={() => {}}
        {...props}
      />
    </ToastProvider>,
  );
  return { ...utils, onSelectResource, onNavigate };
}
const dockTabs = () => within(screen.getByRole('tablist', { name: 'Open panels' })).getAllByRole('tab');

describe('the drawer and the dock', () => {
  beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); mockApi(); });

  it('the dock is under the whole page; the drawer sits with the list, above it', async () => {
    const user = userEvent.setup();
    const { container } = viewer({ selectedResource: web });
    const drawer = screen.getByRole('dialog', { name: 'web' });
    await user.click(within(drawer).getByRole('button', { name: 'Logs for web' }));
    const page = container.querySelector('.rv-main');
    const dock = container.querySelector('.bottom-panel');
    // List and drawer share one box; the dock is its sibling, after it.
    expect(page).toContainElement(drawer);
    expect(page).toContainElement(screen.getByRole('table'));
    expect(page).not.toContainElement(dock);
    expect(page.nextElementSibling).toBe(dock);
    expect(dock.parentElement).toHaveClass('resource-viewer');
    expect(dock).not.toHaveClass('beside-drawer');
    expect(screen.getByTestId('logs')).toHaveTextContent('logs of web');
  });

  it('Logs, YAML and Events of the drawer each open a tab in the dock, and the drawer stays', async () => {
    const user = userEvent.setup();
    const { onNavigate, onSelectResource } = viewer({ selectedResource: web });
    const drawer = screen.getByRole('dialog', { name: 'web' });
    await user.click(within(drawer).getByRole('button', { name: 'Logs for web' }));
    await user.click(within(drawer).getByRole('button', { name: 'Edit YAML of web' }));
    await user.click(within(drawer).getByRole('button', { name: 'Events of web' }));
    expect(dockTabs().map((t) => t.getAttribute('title'))).toEqual(['Logs: web', 'YAML: web', 'Events: web']);
    expect(dockTabs()[2]).toHaveAttribute('aria-selected', 'true');
    // The events are this Deployment's (and what it owns), asked of the server.
    expect(await screen.findByText('Scaled up replica set web-7f9c to 2')).toBeInTheDocument();
    expect(getJson).toHaveBeenCalledWith('/api/events/shop', expect.objectContaining({ params: expect.objectContaining({ workload: 'Deployment/web' }) }));
    // It did not leave the page, and the drawer is still there.
    expect(onNavigate.toEvents).not.toHaveBeenCalled();
    expect(onSelectResource).not.toHaveBeenCalledWith(null);
    expect(screen.getByRole('dialog', { name: 'web' })).toBeInTheDocument();
    // The same tab is not opened twice.
    await user.click(within(drawer).getByRole('button', { name: 'Events of web' }));
    expect(dockTabs()).toHaveLength(3);
  });

  it('"View events" in a row\'s menu opens the same tab, without the drawer', async () => {
    const user = userEvent.setup();
    viewer();
    await user.click(screen.getByRole('button', { name: 'Actions for api' }));
    await user.click(await screen.findByRole('menuitem', { name: 'View events' }));
    expect(dockTabs().map((t) => t.getAttribute('title'))).toEqual(['Events: api']);
    await waitFor(() => expect(getJson).toHaveBeenCalledWith('/api/events/shop', expect.objectContaining({ params: expect.objectContaining({ workload: 'Deployment/api' }) })));
  });

  it('the events tab: no page header, a slim toolbar, and a link to the same events on the Events page', async () => {
    const user = userEvent.setup();
    const { onNavigate } = viewer({ selectedResource: web });
    await user.click(within(screen.getByRole('dialog', { name: 'web' })).getByRole('button', { name: 'Events of web' }));
    await screen.findByText('Scaled up replica set web-7f9c to 2');
    expect(screen.queryByRole('heading', { name: /Cluster Events/ })).toBeNull();
    expect(screen.getByText(/1 event · with its ReplicaSets and Pods/)).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Events of Deployment web' });
    // No namespace column (it is the object's namespace); what happened comes first.
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent.trim())).toEqual(['Type', 'Reason', 'Object', 'Message', 'Count', 'Age']);
    const open = screen.getByRole('link', { name: /Open in Events/ });
    expect(open).toHaveAttribute('href', hrefFor(eventsLink('shop', 'Deployment', 'web')));
    await user.click(open);
    expect(onNavigate.toEvents).toHaveBeenCalledWith('shop', 'Deployment/web');
    // Warnings only: asked of the server again.
    await user.click(screen.getByRole('button', { name: /Warnings/ }));
    await waitFor(() => expect(getJson).toHaveBeenLastCalledWith('/api/events/shop', expect.objectContaining({ params: expect.objectContaining({ type: 'Warning', workload: 'Deployment/web' }) })));
  });

  it('a click in the dock keeps the drawer; a click on the page closes it', async () => {
    const user = userEvent.setup();
    const { container, onSelectResource } = viewer({ selectedResource: web });
    await user.click(within(screen.getByRole('dialog', { name: 'web' })).getByRole('button', { name: 'Logs for web' }));
    // (The drawer starts listening for outside clicks a moment after it opens.)
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    fireEvent.mouseDown(screen.getByTestId('logs'));
    fireEvent.mouseDown(container.querySelector('.bottom-panel-tabs'));
    expect(onSelectResource).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByRole('heading', { level: 1 }));
    expect(onSelectResource).toHaveBeenCalledWith(null);
  });
});

describe('closing on an outside click', () => {
  it('a panel may name more places that count as inside', async () => {
    const inside = document.createElement('div');
    const dock = document.createElement('div');
    dock.className = 'bottom-panel';
    const elsewhere = document.createElement('div');
    document.body.append(inside, dock, elsewhere);
    try {
      const onClose = vi.fn();
      renderHook(() => useClickOutside({ current: inside }, onClose, true, '.bottom-panel'));
      await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
      fireEvent.mouseDown(inside);
      fireEvent.mouseDown(dock);
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.mouseDown(elsewhere);
      expect(onClose).toHaveBeenCalledTimes(1);
      // Without naming it, the dock is outside like anything else.
      const plain = vi.fn();
      renderHook(() => useClickOutside({ current: inside }, plain));
      await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
      fireEvent.mouseDown(dock);
      expect(plain).toHaveBeenCalledTimes(1);
    } finally {
      inside.remove(); dock.remove(); elsewhere.remove();
    }
  });
});

describe('links to the Events page', () => {
  it('work through the shell\'s navigation object (they used to do nothing) and as a function', () => {
    const nav = { toEvents: vi.fn(), toNamespace: vi.fn() };
    expect(navigateVia(nav, eventsLink('shop', 'Pod', 'web-1'))).toBe(true);
    expect(nav.toEvents).toHaveBeenLastCalledWith('shop', 'Pod/web-1');
    expect(navigateVia(nav, eventsNsLink('ops'))).toBe(true);
    expect(nav.toEvents).toHaveBeenLastCalledWith('ops');
    const fn = vi.fn();
    expect(navigateVia(fn, eventsLink('shop', 'Deployment', 'web'))).toBe(true);
    expect(fn).toHaveBeenCalledWith('events', [], { ns: 'shop', workload: 'Deployment/web' });
    expect(hrefFor(eventsLink('shop', 'Deployment', 'web'))).toMatch(/^#\/events\?/);
  });
});
