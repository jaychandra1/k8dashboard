import { useEffect, useMemo, useState } from 'react';
import Icon from './Icons';
import DataTable from './ui/DataTable';
import Badge from './ui/Badge';
import Button from './ui/Button';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import SearchBox from './ui/SearchBox';
import NamespaceMultiSelect from './NamespaceMultiSelect';
import useRequest from '../hooks/useRequest';
import { getJson, p } from '../lib/api';
import { formatAgeSeconds, pluralize } from '../lib/format';
import { byApiKind } from '../lib/kinds';
import { XLink, eventsLink, eventsNsLink, nsLink, resourceLink } from './resources/links';

// "Kind/name" → a link to the involved object's list view (when we have one).
const objectLink = (involved, namespace) => {
  const [kind, ...rest] = String(involved || '').split('/');
  const name = rest.join('/');
  const type = byApiKind[kind];
  return type && name ? resourceLink(type, namespace, name) : null;
};

const eventKey = (e, i) => `${e.namespace || ''}|${e.involvedObject || ''}|${e.reason || ''}|${e.firstTimestamp || ''}|${e.lastTimestamp || ''}|${i}`;

const ALL = 'all';
const PAGE = 100;
// Workloads the filter offers, from /api/resources (Pods come in through
// "View events" on a pod).
const WORKLOAD_GROUPS = [
  ['deployments', 'Deployment', 'Deployments'], ['statefulSets', 'StatefulSet', 'StatefulSets'],
  ['daemonSets', 'DaemonSet', 'DaemonSets'], ['cronJobs', 'CronJob', 'CronJobs'], ['jobs', 'Job', 'Jobs'],
];
const SCOPE_NOTE = {
  Deployment: 'its ReplicaSets and Pods', StatefulSet: 'its Pods and volume claims', DaemonSet: 'its Pods',
  Job: 'its Pods', CronJob: 'its Jobs and their Pods', Pod: 'the Pod',
};

function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/**
 * Cluster events, filtered on the server (before paging): namespace(s), All /
 * Warnings, a search, and one workload — the workload's events include those
 * of what it owns (a Deployment's ReplicaSets and Pods…).
 *
 * Two places show them:
 *   the Events page — a title and every filter in one header row. Filters are
 *     controlled when `onFiltersChange` is given (the page keeps them in the
 *     URL: type, q, workload); otherwise they're local. The namespace picker
 *     shows only with `namespaces` + `onNamespaceChange`.
 *   the dock — `scope={{ namespace, kind, name }}`: one object's events (and
 *     those of what it owns), beside its logs and YAML. A slim toolbar: All /
 *     Warnings, search, refresh, and a link to the same events on the page.
 */
export default function Events({
  namespace = ALL, selectedNamespaces, namespaces, onNamespaceChange, refreshSignal = 0, onNavigate,
  type: typeProp, search: searchProp, workload: workloadProp, onFiltersChange,
  scope,
}) {
  const ns = scope ? scope.namespace : (namespace || ALL);
  const single = ns !== ALL ? ns : null;
  const multi = !scope && !single && Array.isArray(selectedNamespaces) && selectedNamespaces.length > 1 && !selectedNamespaces.includes(ALL)
    ? selectedNamespaces : null;

  const [local, setLocal] = useState({ type: '', q: '', workload: '' });
  const controlled = !scope && typeof onFiltersChange === 'function';
  const type = controlled ? (typeProp || '') : local.type;
  const q = controlled ? (searchProp || '') : local.q;
  const workloadRaw = controlled ? (workloadProp || '') : local.workload;
  // A workload filter only applies to a single namespace; in the dock it is the object itself.
  const workload = scope ? `${scope.kind}/${scope.name}` : (single ? workloadRaw : '');
  const setFilters = (patch) => {
    if (controlled) onFiltersChange(Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v || undefined])));
    else setLocal((s) => ({ ...s, ...patch }));
  };
  const debouncedQ = useDebounced(q.trim());

  // Pages of 100; "Load more" adds one. Back to one page when a filter changes.
  const [pages, setPages] = useState(1);
  const filterKey = `${ns}|${multi?.join(',') || ''}|${type}|${debouncedQ}|${workload}`;
  useEffect(() => { setPages(1); }, [filterKey]);

  const { data, error, loading, refetching, refetch } = useRequest(
    async ({ signal }) => {
      const params = {
        limit: PAGE, type: type || undefined, q: debouncedQ || undefined,
        workload: workload || undefined, namespaces: multi ? multi.join(',') : undefined,
      };
      let out = null;
      for (let page = 1; page <= pages; page++) {
        const r = await getJson(p('api', 'events', ns), { signal, params: { ...params, page } });
        out = out ? { ...r, events: [...out.events, ...(r.events || [])] } : { ...r, events: r.events || [] };
        if (page >= (r.pagination?.pages || 1)) break;
      }
      return out;
    },
    { deps: [filterKey, pages, refreshSignal], dedupeKey: `events:${filterKey}:${pages}` },
  );
  const events = data?.events || [];
  const total = data?.pagination?.total ?? events.length;
  const unfiltered = data?.unfiltered ?? total;
  // In the dock the object is the subject, not a filter.
  const filtered = !!(type || debouncedQ || (!scope && workload));

  // Workloads of the selected namespace, for the page's picker.
  const { data: res } = useRequest(
    ({ signal }) => getJson(p('api', 'resources', single), { signal }),
    { deps: [single, refreshSignal], enabled: !!single && !scope, dedupeKey: `events-workloads:${single}` },
  );
  const workloadOptions = useMemo(() => WORKLOAD_GROUPS
    .map(([key, kind, label]) => ({ kind, label, names: (res?.[key] || []).map((r) => r.name).sort() }))
    .filter((g) => g.names.length), [res]);
  const workloadKnown = workloadOptions.some((g) => g.names.some((n) => `${g.kind}/${n}` === workload));
  const [wKind, ...wRest] = workload.split('/');
  const wName = wRest.join('/');

  const scoped = !!scope;
  const onePod = scope?.kind === 'Pod';
  const columns = useMemo(() => {
    const type$ = { key: 'type', header: 'Type', sortable: true, width: 110, render: (e) => <Badge status={e.type || 'Normal'} kind="event" /> };
    const reason = { key: 'reason', header: 'Reason', sortable: true, width: 160, ellipsis: true, render: (e) => e.reason || '—', title: (e) => e.reason };
    // Message takes the width the fixed columns leave (and wraps), so Count
    // and Age stay on screen at 1280px.
    const message = { key: 'message', header: 'Message', width: 240, fill: true, className: 'event-message', title: () => undefined, render: (e) => e.message || '—' };
    const object = {
      key: 'involvedObject', header: 'Object', sortable: true, ellipsis: true, width: scoped ? 240 : 200,
      render: (e) => { const link = objectLink(e.involvedObject, e.namespace); return link ? <XLink link={link} onNavigate={onNavigate} title={`Open ${e.involvedObject}`}>{e.involvedObject}</XLink> : (e.involvedObject || '—'); },
      title: (e) => e.involvedObject,
    };
    const count = { key: 'count', header: 'Count', sortable: true, align: 'right', mono: true, width: 92, accessor: (e) => e.count ?? 0, render: (e) => e.count ?? '—' };
    const age = { key: 'age', header: 'Age', sortable: true, align: 'right', mono: true, width: 80, accessor: (e) => (e.age == null ? null : e.age), render: (e) => (e.age == null ? '—' : formatAgeSeconds(e.age)) };
    // The dock: what happened first (type, reason), no namespace (it is the
    // object's), and no object column when the object is one pod.
    if (scoped) return [type$, reason, ...(onePod ? [] : [object]), message, count, age];
    const nsCol = { key: 'namespace', header: 'Namespace', sortable: true, ellipsis: true, width: 150, render: (e) => (e.namespace ? <XLink link={onNamespaceChange ? eventsNsLink(e.namespace) : nsLink(e.namespace)} onNavigate={onNavigate} title={`Filter to ${e.namespace}`}>{e.namespace}</XLink> : '—'), title: (e) => e.namespace };
    return [message, nsCol, type$, reason, object, count, age];
  }, [onNavigate, onNamespaceChange, scoped, onePod]);

  const nsLabel = single ? `namespace ${single}` : multi ? `${multi.length} namespaces` : 'all namespaces';
  const clearFilters = () => setFilters({ type: '', q: '', workload: '' });
  const changeNamespaces = (next) => {
    // The workload belongs to the namespace it was picked in.
    if (workloadRaw) setFilters({ workload: '' });
    onNamespaceChange(next);
  };

  const typeSwitch = (
    <div className="events-seg" role="group" aria-label="Event type">
      <button type="button" className={!type ? 'active' : ''} aria-pressed={!type} onClick={() => setFilters({ type: '' })}>All</button>
      <button type="button" className={type === 'Warning' ? 'active' : ''} aria-pressed={type === 'Warning'} onClick={() => setFilters({ type: 'Warning' })}>
        <Icon name="warning" size={13} /> Warnings
      </button>
    </div>
  );
  const search = (
    <SearchBox
      value={q}
      onChange={(v) => setFilters({ q: v })}
      ariaLabel="Search events"
      placeholder="Search events…"
      className="events-search"
    />
  );
  const subject = scoped ? `${scope.kind} ${scope.name}` : '';
  const table = (
    <div className="events-content">
      {error && events.length === 0 ? (
        <ErrorState error={error} title="Couldn't load events" onRetry={refetch} busy={refetching} />
      ) : (
        <>
          {error && <ErrorState compact error={error} title="Latest refresh failed — showing previous events" onRetry={refetch} busy={refetching} />}
          <DataTable
            caption={scoped ? `Events of ${subject}` : `Events in ${nsLabel}${workload ? ` for ${wKind} ${wName}` : ''}`}
            columns={columns}
            rows={events}
            rowKey={eventKey}
            rowName={(e) => `${e.reason || 'event'} ${e.involvedObject || ''}`}
            getRowTone={(e) => (String(e.type).toLowerCase() === 'warning' ? 'warn' : undefined)}
            loading={loading}
            refetching={refetching}
            emptyState={filtered ? (
              <EmptyState
                icon="events"
                size={scoped ? 'sm' : 'md'}
                title="No events match these filters"
                hint={!scoped && workload ? `Nothing recent for ${wKind} ${wName} or ${SCOPE_NOTE[wKind] || 'what it owns'} — events are kept for about an hour.` : 'Try another search, or show all types.'}
                action={<Button variant="secondary" size="sm" onClick={clearFilters}>Clear filters</Button>}
              />
            ) : scoped ? (
              <EmptyState icon="events" size="sm" title="No recent events" hint={`Nothing has happened to ${subject}${onePod ? '' : ` or ${SCOPE_NOTE[scope.kind] || 'what it owns'}`} lately. Kubernetes keeps events for about an hour.`} />
            ) : (
              <EmptyState icon="events" title="No recent events" hint={single ? `No events in namespace ${single}. Try “all namespaces”.` : 'The cluster has not reported any events recently.'} />
            )}
            className="events-table-wrap"
            storageKey={scoped ? 'events:dock' : undefined}
          />
          {events.length < total && (
            <div className="events-more">
              <span>Showing {events.length.toLocaleString()} of {total.toLocaleString()}</span>
              <Button variant="secondary" size="sm" onClick={() => setPages((n) => n + 1)} disabled={refetching || loading}>
                Load {Math.min(PAGE, total - events.length).toLocaleString()} more
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );

  // ---- in the dock: one object's events ----
  if (scoped) {
    return (
      <div className="events-panel">
        <div className="events-panel-toolbar">
          <span className="events-panel-title" title={subject}>
            <Icon name="events" size={14} />
            <b>{scope.name}</b>
          </span>
          <span className="events-panel-note">
            {total.toLocaleString()} {pluralize(total, 'event')}{onePod ? '' : ` · with ${SCOPE_NOTE[scope.kind] || 'what it owns'}`}
          </span>
          <span className="resource-refreshing" aria-live="polite" role="status">{refetching ? 'Refreshing…' : ''}</span>
          <span className="logs-spacer" />
          {typeSwitch}
          {search}
          <Button variant="ghost" size="sm" iconOnly icon="refresh" ariaLabel="Refresh events" title="Refresh" onClick={refetch} disabled={refetching} />
          <XLink className="events-panel-open" link={eventsLink(scope.namespace, scope.kind, scope.name)} onNavigate={onNavigate} title="The same events on the Events page">
            Open in Events <Icon name="arrowRight" size={12} />
          </XLink>
        </div>
        {table}
      </div>
    );
  }

  // ---- the Events page: title and filters in one header row ----
  return (
    <div className="events-container">
      <div className="events-toolbar">
        <div className="events-title">
          <h2><Icon name="events" size={18} /> Cluster Events</h2>
          <span className="resource-count">
            {filtered ? `${total.toLocaleString()} of ${unfiltered.toLocaleString()}` : total.toLocaleString()} {pluralize(filtered ? unfiltered : total, 'event')}
          </span>
        </div>
        <span className="resource-refreshing" aria-live="polite" role="status">{refetching ? 'Refreshing…' : ''}</span>

        <div className="events-filters" role="group" aria-label="Filter events">
          {namespaces && onNamespaceChange && (
            <NamespaceMultiSelect namespaces={namespaces} selected={selectedNamespaces || [ns]} onChange={changeNamespaces} />
          )}
          <label className="events-workload">
            <span className="sr-only">Workload</span>
            <select
              className="ui-select"
              value={workload}
              disabled={!single}
              title={single ? undefined : 'Pick one namespace to filter by workload'}
              onChange={(e) => setFilters({ workload: e.target.value })}
            >
              <option value="">All workloads</option>
              {workload && !workloadKnown && <option value={workload}>{wKind} {wName}</option>}
              {workloadOptions.map((g) => (
                <optgroup key={g.kind} label={g.label}>
                  {g.names.map((n) => <option key={n} value={`${g.kind}/${n}`}>{n}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          {typeSwitch}
          {search}
          {filtered && <button type="button" className="events-clear" onClick={clearFilters}>Clear filters</button>}
        </div>
        <Button variant="secondary" iconOnly icon="refresh" ariaLabel="Refresh events" title="Refresh" className="events-refresh" onClick={refetch} disabled={refetching} />
      </div>

      {workload && (
        <div className="events-scope-row">
          <span className="events-chip" title={`Events of ${workload} and ${SCOPE_NOTE[wKind] || 'what it owns'}`}>
            <Icon name="filter" size={12} /> {wKind} <b>{wName}</b>
            <span className="events-chip-note">+ {SCOPE_NOTE[wKind] || 'what it owns'}</span>
            <button type="button" aria-label={`Remove the ${wKind} ${wName} filter`} onClick={() => setFilters({ workload: '' })}><Icon name="close" size={12} /></button>
          </span>
        </div>
      )}

      {table}
    </div>
  );
}
