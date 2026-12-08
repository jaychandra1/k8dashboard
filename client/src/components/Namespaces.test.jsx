// The Namespaces page: create a namespace, delete one (two steps, the name
// typed), and leave the system ones alone.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Namespaces from './Namespaces';
import { ToastProvider } from './Toast';
import { NamespaceAccessProvider } from './shell/NamespaceAccess';

vi.mock('../lib/api', async (orig) => {
  const actual = await orig();
  return { ...actual, getJson: vi.fn(), postJson: vi.fn(), del: vi.fn() };
});
import { getJson, postJson, del, ApiError } from '../lib/api';

const SLOW = { timeout: 5000 };
const ns = (name, status = 'Active') => ({ name, status, createdAt: '2024-01-01T00:00:00Z', labels: {} });
const LIST = { namespaces: ['default', 'kube-system', 'team-a', 'old'], details: [ns('default'), ns('kube-system'), ns('team-a'), ns('old', 'Terminating')] };

function page({ access } = {}) {
  const onRefresh = vi.fn();
  const ui = <Namespaces onNavigate={{ toNamespace: vi.fn() }} onRefresh={onRefresh} />;
  const utils = render(<ToastProvider>{access ? <NamespaceAccessProvider value={access}>{ui}</NamespaceAccessProvider> : ui}</ToastProvider>);
  return { ...utils, onRefresh };
}
const menuOf = async (user, name) => {
  await user.click(await screen.findByRole('button', { name: `Actions for ${name}` }, SLOW));
  return screen.findByRole('menu');
};

describe('Namespaces: create', () => {
  beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); getJson.mockResolvedValue(LIST); postJson.mockResolvedValue({ success: true }); });

  it('Create asks for a name, checks it as it is typed, and creates the namespace', async () => {
    const user = userEvent.setup();
    const { onRefresh } = page();
    await screen.findByText('team-a', {}, SLOW);
    await user.click(screen.getByRole('button', { name: 'Create namespace' }));
    const dlg = await screen.findByRole('dialog', { name: 'Create namespace' });
    const name = within(dlg).getByRole('textbox', { name: 'Name' });
    const create = within(dlg).getByRole('button', { name: 'Create' });
    expect(create).toBeDisabled();
    // Not a namespace name.
    await user.type(name, 'Team_B');
    expect(name).toHaveValue('team_b'); // typed in lower case
    expect(within(dlg).getByRole('alert')).toHaveTextContent('Use lowercase letters, digits and “-”');
    expect(create).toBeDisabled();
    // One that is taken.
    await user.clear(name);
    await user.type(name, 'team-a');
    expect(within(dlg).getByRole('alert')).toHaveTextContent('A namespace named team-a already exists.');
    expect(create).toBeDisabled();
    expect(postJson).not.toHaveBeenCalled();
    // A good one.
    await user.clear(name);
    await user.type(name, 'team-b{Enter}');
    await waitFor(() => expect(postJson).toHaveBeenCalledWith('/api/apply', { yaml: 'apiVersion: v1\nkind: Namespace\nmetadata:\n  name: team-b\n' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create namespace' })).toBeNull());
    expect(await screen.findByText('Namespace team-b created')).toBeInTheDocument();
    // The list is read again and the shell is told (its namespace pickers list them too).
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(getJson.mock.calls.filter(([u]) => u === '/api/namespaces').length).toBeGreaterThan(1);
  });

  it('a refusal from the cluster is said in the dialog, which stays open', async () => {
    postJson.mockRejectedValue(new ApiError({ status: 403, code: 'forbidden', message: "You don't have permission to create namespaces." }));
    const user = userEvent.setup();
    const { onRefresh } = page();
    await screen.findByText('team-a', {}, SLOW);
    await user.click(screen.getByRole('button', { name: 'Create namespace' }));
    const dlg = await screen.findByRole('dialog', { name: 'Create namespace' });
    await user.type(within(dlg).getByRole('textbox', { name: 'Name' }), 'team-b');
    await user.click(within(dlg).getByRole('button', { name: 'Create' }));
    expect(await within(dlg).findByRole('alert')).toHaveTextContent("You don't have permission to create namespaces.");
    expect(onRefresh).not.toHaveBeenCalled();
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Create namespace' })).toBeNull();
  });
});

describe('Namespaces: delete', () => {
  beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); getJson.mockResolvedValue(LIST); del.mockResolvedValue({ success: true }); });

  it('two steps, the second with the name typed; then the namespace is deleted', async () => {
    const user = userEvent.setup();
    const { onRefresh } = page();
    const menu = await menuOf(user, 'team-a');
    await user.click(within(menu).getByRole('menuitem', { name: 'Delete…' }));
    let dlg = await screen.findByRole('dialog', { name: 'Delete namespace' });
    expect(dlg).toHaveTextContent('Everything in it is deleted with it');
    await user.click(within(dlg).getByRole('button', { name: 'Delete' }));
    expect(del).not.toHaveBeenCalled();
    dlg = await screen.findByRole('dialog', { name: 'Delete namespace' });
    expect(dlg).toHaveTextContent('Are you absolutely sure?');
    const confirm = within(dlg).getByRole('button', { name: 'Yes, delete' });
    expect(confirm).toBeDisabled();
    await user.type(within(dlg).getByRole('textbox'), 'team-a');
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    await waitFor(() => expect(del).toHaveBeenCalledWith('/api/resource/-/namespace/team-a'));
    expect(await screen.findByText('Namespace team-a is being deleted')).toBeInTheDocument();
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Delete namespace' })).toBeNull();
  });

  it('Cancel deletes nothing; a refusal is said in the dialog', async () => {
    del.mockRejectedValue(new ApiError({ status: 403, code: 'forbidden', message: "You don't have permission to delete namespaces." }));
    const user = userEvent.setup();
    const { onRefresh } = page();
    let menu = await menuOf(user, 'team-a');
    await user.click(within(menu).getByRole('menuitem', { name: 'Delete…' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Delete namespace' })).getByRole('button', { name: 'Cancel' }));
    expect(del).not.toHaveBeenCalled();

    menu = await menuOf(user, 'team-a');
    await user.click(within(menu).getByRole('menuitem', { name: 'Delete…' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Delete namespace' })).getByRole('button', { name: 'Delete' }));
    const dlg = await screen.findByRole('dialog', { name: 'Delete namespace' });
    await user.type(within(dlg).getByRole('textbox'), 'team-a');
    await user.click(within(dlg).getByRole('button', { name: 'Yes, delete' }));
    expect(await within(dlg).findByRole('alert')).toHaveTextContent("You don't have permission to delete namespaces.");
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('system namespaces, and one already being deleted, cannot be deleted — and say why', async () => {
    const user = userEvent.setup();
    page();
    for (const [name, why] of [['kube-system', 'System namespace'], ['default', 'System namespace'], ['old', 'Being deleted']]) {
      const menu = await menuOf(user, name);
      const item = within(menu).getByRole('menuitem', { name: new RegExp(`^Delete….*${why}`) });
      expect(item, name).toHaveAttribute('aria-disabled', 'true');
      expect(within(menu).getByRole('menuitem', { name: 'View pods' })).toBeInTheDocument();
      await user.keyboard('{Escape}');
    }
    expect(del).not.toHaveBeenCalled();
  });
});

describe('Namespaces: someone who may not list namespaces', () => {
  it('keeps their own list (take one off it), with no Create and no Delete', async () => {
    getJson.mockResolvedValue({ namespaces: ['qaenv'], details: [], restricted: true });
    const access = { restricted: true, namespaces: ['qaenv'], add: vi.fn(), remove: vi.fn(async () => {}) };
    const user = userEvent.setup();
    page({ access });
    const menu = await menuOf(user, 'qaenv');
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent.trim())).toEqual(['View pods', 'Remove from my namespaces']);
    expect(screen.queryByRole('button', { name: 'Create namespace' })).toBeNull();
    await user.click(within(menu).getByRole('menuitem', { name: 'Remove from my namespaces' }));
    expect(access.remove).toHaveBeenCalledWith('qaenv');
    expect(del).not.toHaveBeenCalled();
  });
});
