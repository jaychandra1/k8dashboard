import { useId, useMemo, useState } from 'react';
import Icon from './Icons';
import Button from './ui/Button';
import Modal, { ConfirmModal } from './ui/Modal';
import DataTable from './ui/DataTable';
import { nameRoom } from './ui/tableColumns';
import SearchBox from './ui/SearchBox';
import Badge from './ui/Badge';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import useRequest from '../hooks/useRequest';
import useDocumentTitle from '../hooks/useDocumentTitle';
import { getJson, postJson, del, p, errorMessage } from '../lib/api';
import { formatAge, pluralize } from '../lib/format';
import { statusTone } from '../lib/status';
import { XLink, nsLink, navigateVia } from './resources/links';
import { useToast } from './Toast';
import { useNamespaceAccess, AddNamespaceForm, RESTRICTED_HINT } from './shell/NamespaceAccess';

// A namespace's name: a DNS label.
const NAME = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
// Kubernetes itself refuses to delete these.
const SYSTEM = new Set(['default', 'kube-system', 'kube-public', 'kube-node-lease']);

/**
 * The cluster's namespaces: open one, create one, delete one.
 * `onRefresh` tells the shell after a change (its namespace pickers list them too).
 */
export default function Namespaces({ onSelectNamespace, refreshSignal = 0, onNavigate, onRefresh }) {
  useDocumentTitle('Namespaces');
  const uid = useId();
  const [search, setSearch] = useState('');
  const { data, error, loading, refetching, refetch } = useRequest(
    ({ signal }) => getJson(p('api', 'namespaces'), { signal }),
    { deps: [refreshSignal], dedupeKey: 'namespaces:list' },
  );
  // A user who may not list namespaces sees the ones they added (and can add
  // or remove them here): that list lives in the shell, not in this request.
  const access = useNamespaceAccess();
  const toast = useToast();
  const restricted = access.restricted || data?.restricted === true;
  const items = useMemo(
    () => (restricted
      ? access.namespaces.map((n) => ({ name: n, status: 'Active' }))
      : data?.details || (data?.namespaces || []).map((n) => ({ name: n, status: 'Active' }))),
    [data, restricted, access.namespaces],
  );
  const changed = () => { refetch(); onRefresh?.(); };

  // ---- create ----
  const [creating, setCreating] = useState(null); // { name, busy, error }
  const newName = (creating?.name || '').trim();
  const nameError = !newName ? null
    : !NAME.test(newName) ? 'Use lowercase letters, digits and “-”; start and end with a letter or digit (63 characters at most).'
      : items.some((n) => n.name === newName) ? `A namespace named ${newName} already exists.`
        : null;
  const create = async () => {
    if (!creating || creating.busy || !newName || nameError) return;
    setCreating((c) => ({ ...c, busy: true, error: null }));
    try {
      await postJson('/api/apply', { yaml: `apiVersion: v1\nkind: Namespace\nmetadata:\n  name: ${newName}\n` });
      toast.success(`Namespace ${newName} created`, { title: 'Namespaces' });
      setCreating(null);
      changed();
    } catch (e) {
      setCreating((c) => (c ? { ...c, busy: false, error: errorMessage(e, 'The namespace could not be created.') } : c));
    }
  };

  // ---- delete (two steps: it takes everything in the namespace with it) ----
  const [deleting, setDeleting] = useState(null); // { name, step, busy, error }
  const remove = async () => {
    if (!deleting || deleting.busy) return;
    const { name } = deleting;
    setDeleting((d) => ({ ...d, busy: true, error: null }));
    try {
      await del(p('api', 'resource', '-', 'namespace', name));
      // Kubernetes empties the namespace first: it shows as Terminating until that is done.
      toast.success(`Namespace ${name} is being deleted`, { title: 'Namespaces' });
      setDeleting(null);
      changed();
    } catch (e) {
      setDeleting((d) => (d ? { ...d, busy: false, error: errorMessage(e, 'The namespace could not be deleted.') } : d));
    }
  };

  const rowActions = (ns) => {
    const open = { icon: 'pod', label: 'View pods', onSelect: () => select(ns) };
    // Someone who may not list namespaces keeps their own list: they take one off it.
    if (restricted) {
      return access.remove ? [open, { divider: true }, {
        label: 'Remove from my namespaces',
        icon: 'delete',
        onSelect: () => access.remove(ns.name).catch((e) => toast.error(errorMessage(e, 'The namespace could not be removed.'), { title: 'Namespaces' })),
      }] : [open];
    }
    const system = SYSTEM.has(ns.name);
    return [open, { divider: true }, {
      icon: 'delete', label: 'Delete…', danger: true,
      disabled: system || ns.status === 'Terminating',
      hint: system ? 'System namespace' : ns.status === 'Terminating' ? 'Being deleted' : undefined,
      onSelect: () => setDeleting({ name: ns.name, step: 1 }),
    }];
  };
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return needle ? items.filter((n) => n.name.toLowerCase().includes(needle)) : items;
  }, [items, search]);

  const select = (ns) => {
    if (onSelectNamespace) onSelectNamespace(ns);
    else navigateVia(onNavigate, nsLink(ns.name));
  };

  const columns = useMemo(() => [
    {
      key: 'name', header: 'Name', sortable: true, ellipsis: true, width: 300, maxWidth: 460, fit: nameRoom,
      render: (ns) => (
        <XLink
          className="xlink resource-name-cell"
          link={nsLink(ns.name)}
          onNavigate={onSelectNamespace ? () => onSelectNamespace(ns) : onNavigate}
          title={`View ${ns.name} workloads`}
        >
          <Icon name="namespace" size={15} className="rn-icon" />
          <span className="rn-text">{ns.name}</span>
        </XLink>
      ),
      title: (ns) => ns.name,
    },
    { key: 'status', header: 'Status', sortable: true, width: 130, accessor: (ns) => ns.status || 'Active', render: (ns) => <Badge status={ns.status || 'Active'} kind="namespace" /> },
    {
      // The labels take the room the other columns leave, on one line; the tooltip has them all.
      key: 'labels', header: 'Labels', width: 320, fill: true, accessor: (ns) => Object.keys(ns.labels || {}).length,
      title: (ns) => Object.entries(ns.labels || {}).map(([k, v]) => (v ? `${k}=${v}` : k)).join(', ') || undefined,
      render: (ns) => {
        const entries = Object.entries(ns.labels || {});
        if (!entries.length) return '—';
        return (
          <span className="drawer-chips">
            {entries.slice(0, 3).map(([k, v]) => <span key={k} className="drawer-chip">{k}{v ? `=${v}` : ''}</span>)}
            {entries.length > 3 && <span className="drawer-chip muted">+{entries.length - 3}</span>}
          </span>
        );
      },
    },
    { key: 'age', header: 'Age', sortable: true, align: 'right', mono: true, width: 80, accessor: (ns) => (ns.createdAt ? Date.parse(ns.createdAt) : null), render: (ns) => formatAge(ns.createdAt) },
  ], [onSelectNamespace, onNavigate]);

  return (
    <div className="resource-viewer">
      <div className="resource-header">
        <div>
          <h1 className="resource-title">
            <Icon name="namespace" size={18} />
            Namespaces
          </h1>
          <span className="resource-count">{filtered.length} {pluralize(filtered.length, 'item')}</span>
          <span className="resource-refreshing" aria-live="polite" role="status">{refetching ? 'Refreshing…' : ''}</span>
        </div>
        <div className="resource-controls">
          <SearchBox value={search} onChange={setSearch} ariaLabel="Search namespaces" placeholder="Search namespaces…" shortcut="/" />
          {!restricted && (
            <Button variant="primary" icon="plus" ariaLabel="Create namespace" onClick={() => setCreating({ name: '' })}>Create</Button>
          )}
        </div>
      </div>

      {restricted && (
        <div className="ns-restricted-bar">
          <Icon name="shield" size={15} />
          <span>{RESTRICTED_HINT}</span>
          <AddNamespaceForm compact />
        </div>
      )}

      <div className="resource-table-wrapper">
        {error && items.length === 0 && !restricted ? (
          <ErrorState error={error} title="Couldn't load namespaces" onRetry={refetch} busy={refetching} />
        ) : (
          <DataTable
            caption="Namespaces"
            columns={columns}
            rows={filtered}
            rowKey={(ns) => ns.name}
            rowName={(ns) => ns.name}
            onRowActivate={select}
            rowActions={rowActions}
            getRowTone={(ns) => (statusTone('namespace', ns.status) === 'bad' ? 'bad' : undefined)}
            loading={loading}
            refetching={refetching}
            emptyState={<EmptyState icon="namespace" title={restricted && !search ? 'No namespaces added yet' : 'No namespaces found'} hint={search ? `Nothing matches “${search}”.` : restricted ? 'Add the namespace you were given access to, above.' : 'The cluster reported no namespaces.'} />}
            initialSort={{ key: 'name', dir: 'asc' }}
            storageKey="namespaces"
          />
        )}
      </div>

      {creating && (
        <Modal
          open
          icon="namespace"
          size="sm"
          title="Create namespace"
          onClose={creating.busy ? undefined : () => setCreating(null)}
          footer={(
            <>
              <Button variant="secondary" onClick={() => setCreating(null)} disabled={creating.busy}>Cancel</Button>
              <Button variant="primary" onClick={create} disabled={!newName || !!nameError} busy={creating.busy}>Create</Button>
            </>
          )}
        >
          <form onSubmit={(e) => { e.preventDefault(); create(); }}>
            <label htmlFor={`${uid}-name`} className="ui-modal-label">Name</label>
            <input
              id={`${uid}-name`}
              className="ui-modal-input"
              type="text"
              data-autofocus
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={63}
              placeholder="e.g. team-payments"
              value={creating.name}
              onChange={(e) => setCreating((c) => ({ ...c, name: e.target.value.toLowerCase(), error: null }))}
              aria-invalid={nameError || creating.error ? 'true' : undefined}
              aria-describedby={`${uid}-name-help`}
            />
            {nameError || creating.error
              ? <p id={`${uid}-name-help`} className="ui-modal-error" role="alert">{nameError || creating.error}</p>
              : <p id={`${uid}-name-help`} className="ui-modal-hint">Lowercase letters, digits and “-”.</p>}
          </form>
        </Modal>
      )}

      {deleting && (
        <ConfirmModal
          open
          danger
          icon="delete"
          title="Delete namespace"
          busy={deleting.busy}
          message={deleting.step === 2
            ? <><b>Are you absolutely sure?</b> This permanently deletes <b>{deleting.name}</b> and everything in it, and cannot be undone.</>
            : <>Delete <b>{deleting.name}</b>? Everything in it is deleted with it: workloads, services, configuration, secrets and volume claims. This cannot be undone.</>}
          confirmLabel={deleting.step === 2 ? 'Yes, delete' : 'Delete'}
          requireTyped={deleting.step === 2 ? deleting.name : undefined}
          onConfirm={() => (deleting.step === 2 ? remove() : setDeleting((d) => ({ ...d, step: 2 })))}
          onCancel={() => setDeleting(null)}
        >
          {deleting.error && <p className="ui-modal-error" role="alert">{deleting.error}</p>}
        </ConfirmModal>
      )}
    </div>
  );
}
