import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './App.css';
import Navigation from './components/Navigation';
import TopBar from './components/TopBar';
import ClusterSwitcher from './components/ClusterSwitcher';
import Icon from './components/Icons';
import Tooltip from './components/ui/Tooltip';
import CommandPalette from './components/CommandPalette';
import KubeConfigModal from './components/KubeConfigModal';
import TitleBar, { hasTitleBar } from './components/TitleBar';
import AuthErrorModal from './components/AuthErrorModal';
import AzureIntegration from './components/AzureIntegration';
import GkeIntegration from './components/GkeIntegration';
import AwsIntegration from './components/AwsIntegration';
import Assistant from './components/Assistant';
import AgentPanel from './components/AgentPanel';
import { useToast } from './components/Toast';
import TokenPrompt from './components/ui/TokenPrompt';
import ErrorBoundary from './components/ui/ErrorBoundary';
import useHashRoute from './hooks/useHashRoute';
import useDocumentTitle from './hooks/useDocumentTitle';
import useRequest from './hooks/useRequest';
import { bootstrapTokenFromHash, getToken, onUnauthorized, getJson } from './lib/api';
import { rememberConnection, rememberedConnection, forgetConnection } from './lib/session';
import { RESOURCE_TYPES, byKey, pluralKey } from './lib/kinds';
import { refreshMs } from './components/RefreshControl';
import useAuthGate from './components/shell/useAuthGate';
import useContexts from './components/shell/useContexts';
import RemoveClusterDialog from './components/RemoveClusterDialog';
import Home from './components/Home';
import Preferences from './components/Preferences';
import { CONNECT_STEPS } from './components/shell/useContexts';
import useNamespaces from './components/shell/useNamespaces';
import { NamespaceAccessProvider } from './components/shell/NamespaceAccess';
import useResourceFanOut from './components/shell/useResourceFanOut';
import useNavDrawer from './components/shell/useNavDrawer';
import ShortcutsSheet from './components/shell/ShortcutsSheet';
import UpdateDialogs from './components/UpdateDialogs';
import AboutDialog, { openAbout } from './components/AboutDialog';
import ViewOutlet from './components/shell/ViewOutlet';
import LoadingScreen from './components/shell/LoadingScreen';
import ContextPickerModal, { OPEN_CONTEXTS_EVENT } from './components/ContextPickerModal';
import {
  ALL, DEFAULT_VIEW, nsFromQuery, nsToQuery, isKnownView, isResourceView,
  selectionFromRoute, selectionToParams, crSelectionFromRoute, crSelectionToParams, namespaceTargetView,
} from './components/shell/routes';

// Pull `#token=…` into sessionStorage before the first request (main.jsx does
// this too; calling it again is a no-op once the hash is scrubbed).
bootstrapTokenFromHash();

const isEditable = (el) => {
  if (!el || el === document.body) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
    || el.getAttribute?.('role') === 'textbox' || !!el.closest?.('.xterm');
};

const byPlural = Object.fromEntries(RESOURCE_TYPES.map((t) => [t.plural, t]));

// A context switch shows the branded LoadingScreen over <main> until the new
// cluster's summary is on screen — but never longer than this, so a slow
// cluster hands over to the view's own skeletons instead of trapping the user.
const SWITCH_OVERLAY_CAP_MS = 8000;

function App() {
  const toast = useToast();

  // ---- token gate --------------------------------------------------------
  const [tokenOk, setTokenOk] = useState(() => !!getToken());
  const [session, setSession] = useState(0); // bumps after a (re)connect so the gate re-runs
  useEffect(() => onUnauthorized(() => setTokenOk(false)), []);
  const onTokenSuccess = useCallback(() => { setTokenOk(true); setSession((s) => s + 1); }, []);

  // ---- routing -----------------------------------------------------------
  const { route, navigate, back, forward, canBack, canForward, setQuery } = useHashRoute();
  const view = route.view;
  const selectedNamespaces = useMemo(() => nsFromQuery(route.query), [route.query]);
  const selectedKey = useMemo(() => selectionFromRoute(route), [route]);
  const crSelection = useMemo(() => crSelectionFromRoute(route), [route]);
  const subView = view === 'argocd' ? (route.params[0] || 'dashboard') : view === 'security' ? (route.params[0] || 'overview') : null;
  const prefSection = view === 'preferences' ? (route.params[0] || 'kubernetes') : null;
  const focusNode = view === 'nodes' ? (route.params[0] || null) : null;
  const nsQuery = route.query.ns;

  // Unknown view key in the hash → the landing view (Cluster overview).
  useEffect(() => {
    if (!isKnownView(view)) navigate(DEFAULT_VIEW, [], {}, { replace: true });
  }, [view, navigate]);

  // ---- theme -------------------------------------------------------------
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem('theme') || 'system'; } catch { return 'system'; } });
  useEffect(() => {
    try { localStorage.setItem('theme', theme); } catch { /* ignore */ }
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      const eff = theme === 'system' ? (mq.matches ? 'light' : 'dark') : theme;
      document.documentElement.setAttribute('data-theme', eff);
    };
    apply();
    if (theme !== 'system') return undefined;
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);

  // ---- auth gate / contexts / data ---------------------------------------
  const gate = useAuthGate({ enabled: tokenOk, session, toast });
  const { configStatus, authOk } = gate;
  const contextKey = configStatus.currentContext || '';

  // Connecting: nothing connects at startup; the app opens on Home and a
  // connection starts when the user picks a cluster (useContexts.connect),
  // landing on the Dashboard (POST_SWITCH_VIEW).
  const { connect, switchContext, afterSwitch, resume, cancel: cancelConnect, disconnect, switching, switchTarget, step: connectStep } = useContexts({ gate, toast });

  // ---- a reload inside a cluster -------------------------------------------
  // Ctrl+R, Ctrl+Shift+R and F5 reload the page, which starts the app again.
  // When this window was connected (lib/session) and the backend still holds
  // that connection, the app comes back to the same cluster on the same page:
  // the sign-in is checked again and the URL is left alone. A new window, or
  // the app started again, has nothing remembered and opens on Home.
  const [resuming, setResuming] = useState(() => (rememberedConnection() ? { context: rememberedConnection() } : null));
  const resumeStarted = useRef(false);
  useEffect(() => {
    if (!resuming || resumeStarted.current || !tokenOk || !gate.configChecked) return;
    resumeStarted.current = true;
    const here = configStatus.connected && configStatus.currentContext === resuming.context;
    if (!here) {
      // The backend restarted, or is on another cluster: Home, as at startup.
      forgetConnection();
      setResuming(null);
      return;
    }
    Promise.resolve(resume(resuming.context)).finally(() => setResuming(null));
  }, [resuming, tokenOk, gate.configChecked, configStatus.connected, configStatus.currentContext, resume]);
  useEffect(() => {
    if (authOk && contextKey) rememberConnection(contextKey);
  }, [authOk, contextKey]);
  const authOkRef = useRef(authOk); authOkRef.current = authOk;

  // ---- remove a cluster (switcher menu, Preferences → Kubernetes) ----------
  // The open cluster removed: K8Board is already on another one (server side),
  // so the usual post-switch path runs; the last one removed: the kubeconfig
  // screen comes up.
  const [removeTarget, setRemoveTarget] = useState(null);
  const openRemoveCluster = useCallback((ctx) => { if (ctx) setRemoveTarget(ctx); }, []);

  // ---- the Switch cluster window, and coming back to it ----------------------
  // The window (ContextPickerModal) is where a connected user changes, adds or
  // removes a cluster. A dialog opened from it (add AWS/Azure/Google clusters,
  // a kubeconfig file, remove a cluster) takes its place, and closing that
  // dialog — Cancel, the X, or after it has finished — brings the window back,
  // so the user is where they started. Opened from anywhere else (Home, the
  // menus, Preferences), the same dialogs just close.
  const [contextsOpen, setContextsOpen] = useState(false);
  const pickerReturn = useRef(false);
  const openContexts = useCallback(() => { pickerReturn.current = false; setContextsOpen(true); }, []);
  const closeContexts = useCallback(() => setContextsOpen(false), []);
  const backToPicker = useCallback(() => {
    if (!pickerReturn.current) return;
    pickerReturn.current = false;
    if (authOkRef.current) setContextsOpen(true);
  }, []);
  /** Run `open` (a dialog) in the window's place; it comes back when that dialog closes. */
  const fromPicker = useCallback((open) => (...args) => {
    setContextsOpen(false);
    pickerReturn.current = true;
    open(...args);
  }, []);
  const closeRemoveCluster = useCallback(() => { setRemoveTarget(null); backToPicker(); }, [backToPicker]);
  const onClusterRemoved = useCallback((out) => {
    setRemoveTarget(null);
    toast.success(`Removed ${out?.context || 'the cluster'} from your kubeconfig`, { title: 'Cluster' });
    // The connected cluster removed: back to Home (no silent connection to another one).
    if (out?.current && authOkRef.current) { pickerReturn.current = false; disconnect(); } else backToPicker();
    gate.fetchConfigStatus();
  }, [toast, disconnect, gate, backToPicker]);

  // ---- context-switch loading screen ------------------------------------
  // Shown over <main> from the moment a switch starts (`switching`) until the
  // switch has settled (config status + auth re-checked) AND the Cluster view
  // has reported its first summary for the new context — capped at
  // SWITCH_OVERLAY_CAP_MS. Navigating away from the Cluster view also ends it.
  const [overlayAt, setOverlayAt] = useState(0); // start time of the current overlay, 0 = hidden
  const [summaryFor, setSummaryFor] = useState(null); // context name of the latest Cluster summary payload
  const onClusterSummary = useCallback((ctx) => setSummaryFor(ctx || ''), []);
  useEffect(() => {
    if (switching) { setOverlayAt(Date.now()); setSummaryFor(null); }
  }, [switching]);
  useEffect(() => {
    if (!overlayAt) return undefined;
    const t = setTimeout(() => setOverlayAt(0), SWITCH_OVERLAY_CAP_MS);
    return () => clearTimeout(t);
  }, [overlayAt]);
  const summaryReady = summaryFor != null && (!switchTarget || !summaryFor || summaryFor === switchTarget);
  useEffect(() => {
    if (overlayAt && !switching && (!switchTarget || summaryReady || view !== 'cluster')) setOverlayAt(0);
  }, [overlayAt, switching, switchTarget, summaryReady, view]);
  const showSwitchOverlay = overlayAt > 0 && authOk;

  const ns = useNamespaces({ enabled: tokenOk && authOk, contextKey, toast });
  const namespaces = ns.namespaces;
  // A user who may not list namespaces adds theirs by name (shell/NamespaceAccess).
  const nsAccess = useMemo(
    () => ({ restricted: ns.restricted, namespaces, add: ns.add, remove: ns.remove }),
    [ns.restricted, namespaces, ns.add, ns.remove],
  );

  const fanOut = useResourceFanOut({ enabled: tokenOk && authOk, contextKey, view, selectedNamespaces, allNamespaces: namespaces });
  const { allResources, partialErrors } = fanOut;
  const resources = useMemo(() => (isResourceView(view) ? (allResources[pluralKey(view)] || []) : null), [view, allResources]);
  const selectedResource = useMemo(() => {
    if (!selectedKey || !resources) return null;
    return resources.find((r) => r.name === selectedKey.name && (r.namespace || '') === (selectedKey.namespace || '')) || null;
  }, [selectedKey, resources]);

  // Surface backend `partial: true` results without blocking the view. What
  // the user simply isn't allowed to list is not a failure: the view itself
  // says "no access" (ResourceViewer), and nothing is announced.
  const failures = useMemo(() => partialErrors.filter((e) => !e.forbidden), [partialErrors]);
  const partialKey = failures.map((e) => `${e.kind}:${e.namespace || ''}`).join('|');
  useEffect(() => {
    if (!partialKey) return;
    const kinds = Array.from(new Set(failures.filter((e) => e.kind !== '*').map((e) => byPlural[e.kind]?.label || e.kind)));
    const nsFailed = Array.from(new Set(failures.filter((e) => e.kind === '*').map((e) => e.namespace)));
    const parts = [];
    if (kinds.length) parts.push(kinds.join(', '));
    if (nsFailed.length) parts.push(`namespace${nsFailed.length > 1 ? 's' : ''} ${nsFailed.join(', ')}`);
    toast.warning(`Some resources could not be loaded: ${parts.join('; ')}`, { title: 'Partial results' });
  // partialKey summarises the failures; toast is stable
  }, [partialKey, failures, toast]);

  // Optional integrations (Argo CD) on the active cluster.
  const argo = useRequest(
    ({ signal }) => getJson('/api/argocd/status', { signal }).then((d) => !!d?.installed),
    { deps: [contextKey], enabled: tokenOk && authOk, dedupeKey: `argocd-status:${contextKey}`, keepPreviousData: false },
  );
  const argocdInstalled = !!argo.data;

  // ---- refresh -----------------------------------------------------------
  const [refreshInterval, setRefreshInterval] = useState(() => { try { return localStorage.getItem('refreshInterval') || 'auto'; } catch { return 'auto'; } });
  useEffect(() => { try { localStorage.setItem('refreshInterval', refreshInterval); } catch { /* ignore */ } }, [refreshInterval]);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const refreshing = ns.refetching || fanOut.refetching;
  const nsRefetch = ns.refetch;
  const fanRefetch = fanOut.refetch;
  const fanActive = fanOut.active;
  const handleRefresh = useCallback(() => {
    setRefreshSignal((n) => n + 1);
    nsRefetch();
    if (fanActive) fanRefetch();
  }, [nsRefetch, fanRefetch, fanActive]);
  const refreshRef = useRef(handleRefresh); refreshRef.current = handleRefresh;
  useEffect(() => {
    const ms = refreshMs(refreshInterval);
    if (!ms || !authOk) return undefined;
    const id = setInterval(() => refreshRef.current(), ms);
    return () => clearInterval(id);
  }, [refreshInterval, authOk]);

  // ---- navigation helpers (stable) ----------------------------------------
  const nsQueryRef = useRef(nsQuery); nsQueryRef.current = nsQuery;
  const routeRef = useRef(route); routeRef.current = route;

  const goView = useCallback((key, params = []) => {
    navigate(key, params, { ns: nsQueryRef.current });
  }, [navigate]);
  // From the Dashboard: its counts are cluster-wide, so the list opens on all namespaces.
  const openClusterWide = useCallback((key) => {
    navigate(key, [], { ns: nsToQuery([ALL]) });
  }, [navigate]);

  const setSelectedNamespaces = useCallback((list) => {
    const r = routeRef.current;
    const keepParams = r.view === 'argocd' || r.view === 'security' || r.view === 'preferences' || r.view === 'customResources';
    navigate(r.view, keepParams ? r.params : [], { ...r.query, ns: nsToQuery(list) });
  }, [navigate]);

  const onSelectResource = useCallback((res) => {
    const r = routeRef.current;
    navigate(r.view, selectionToParams(res), r.query);
  }, [navigate]);

  const onSelectCustomResource = useCallback((sel) => {
    navigate('customResources', crSelectionToParams(sel), { ns: nsQueryRef.current });
  }, [navigate]);

  const onSubViewChange = useCallback((sub) => {
    const r = routeRef.current;
    if (r.params[0] === sub) return;
    navigate(r.view, [sub], r.query);
  }, [navigate]);

  const openPreferences = useCallback((section = 'kubernetes') => navigate('preferences', [section], {}), [navigate]);
  const onPrefSectionChange = useCallback((section) => navigate('preferences', [section], {}, { replace: true }), [navigate]);
  const closePreferences = useCallback(() => { if (canBack) back(); else navigate(DEFAULT_VIEW); }, [canBack, back, navigate]);
  const onFocusHandled = useCallback(() => {
    const r = routeRef.current;
    if (r.view === 'nodes' && r.params.length) navigate('nodes', [], r.query, { replace: true });
  }, [navigate]);
  const goEvents = useCallback(() => goView('events'), [goView]);
  const goAiSettings = useCallback(() => openPreferences('external-tools'), [openPreferences]);
  const goPrefs = useCallback(() => openPreferences('kubernetes'), [openPreferences]);
  // The sidebar gear toggles: a second click closes Preferences.
  const togglePrefs = useCallback(
    () => (routeRef.current.view === 'preferences' ? closePreferences() : openPreferences('kubernetes')),
    [closePreferences, openPreferences]
  );

  // Cross-navigation used by tables, drawers and the topology/nodes views.
  const nav = useMemo(() => ({
    toNamespace: (namespace) => {
      if (!namespace) return;
      navigate(namespaceTargetView(routeRef.current.view), [], { ns: namespace });
    },
    toNode: (name) => { if (name) navigate('nodes', [name], { ns: nsQueryRef.current }); },
    toResource: ({ type, namespace, name }) => {
      if (!type || !name) return;
      navigate(type, selectionToParams({ namespace, name }), { ns: nsToQuery(namespace ? [namespace] : [ALL]) });
    },
    // Open the Pods view scoped to a workload. We rarely have the exact pod name
    // (e.g. Trivy attributes CVEs to the owning ReplicaSet), so filter the pod
    // list by the owner name — pods are named `<owner>-<hash>` and match.
    toPods: (namespace, nameFilter) => {
      navigate('pod', [], { ns: nsToQuery(namespace ? [namespace] : [ALL]), q: nameFilter || undefined });
    },
    // The Events page for a namespace, or for one workload ("Deployment/web") in it.
    toEvents: (namespace, workload) => {
      navigate('events', [], { ns: nsToQuery(namespace ? [namespace] : [ALL]), workload: (namespace && workload) || undefined });
    },
  }), [navigate]);

  // ---- overlays -----------------------------------------------------------
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [cloud, setCloud] = useState(null); // null | { kind: 'azure', mode: null|'az' } | { kind: 'aws' } | { kind: 'gke' }
  // When the failing cluster uses kubelogin/azurecli, the fix is `az login`, so
  // the auth-error "Sign in to Azure" opens the modal in CLI-login mode.
  const openAzure = useCallback((mode) => setCloud({ kind: 'azure', mode: mode === 'az' ? 'az' : null }), []);
  const openAws = useCallback(() => setCloud({ kind: 'aws' }), []);
  const openGke = useCallback(() => setCloud({ kind: 'gke' }), []);
  const closeCloud = useCallback(() => { setCloud(null); backToPicker(); }, [backToPicker]);
  const { setForceConfigModal } = gate;
  const openLocal = useCallback(() => setForceConfigModal(true), [setForceConfigModal]);
  const closeLocal = useCallback(() => { setForceConfigModal(false); backToPicker(); }, [setForceConfigModal, backToPicker]);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);
  const { fetchConfigStatus, retryAuth } = gate;
  // A cloud import adds clusters: Home lists them; a connected app re-reads its kubeconfig.
  const onCloudImported = useCallback(async () => { await fetchConfigStatus(); if (authOkRef.current) retryAuth(); }, [fetchConfigStatus, retryAuth]);

  // Global keyboard: ⌘K palette, ? shortcuts, / focus search.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); setPaletteOpen((o) => !o); return; }
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (isEditable(e.target)) return;
      if (e.key === '?') { e.preventDefault(); setShortcutsOpen(true); }
      else if (e.key === '/') {
        const el = document.querySelector('#main input[type="search"], #main .ui-search-input');
        if (el) { e.preventDefault(); el.focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---- responsive nav drawer ---------------------------------------------
  const drawer = useNavDrawer({ routeKey: `${view}/${route.params.join('/')}` });

  // The Switch cluster window opens from the top-bar cluster button, the
  // palette and the desktop Clusters menu; anything may also dispatch
  // OPEN_CONTEXTS_EVENT on window to open it.
  useEffect(() => {
    window.addEventListener(OPEN_CONTEXTS_EVENT, openContexts);
    return () => window.removeEventListener(OPEN_CONTEXTS_EVENT, openContexts);
  }, [openContexts]);

  // Desktop host (Electron main process) → renderer. The native "Clusters" menu
  // talks to the backend over HTTP itself and then dispatches
  //   window.dispatchEvent(new CustomEvent('kubepilot:host', { detail }))
  // with detail = { type: 'context-changed', context? } | { type: 'open-contexts' }
  //             | { type: 'add-cluster', provider: 'aws' | 'azure' | 'gcp' }.
  // The Help menu's events (show-release-notes, check-updates)
  // are handled by <UpdateDialogs>; show-about by <AboutDialog>.
  const hostRef = useRef(null);
  hostRef.current = { afterSwitch, openContexts, openAws, openAzure, openGke };
  useEffect(() => {
    const onHost = (e) => {
      const d = e?.detail || {};
      const h = hostRef.current;
      if (!h) return;
      if (d.type === 'context-changed') h.afterSwitch(typeof d.context === 'string' ? d.context : undefined);
      else if (d.type === 'open-contexts') h.openContexts();
      else if (d.type === 'add-cluster') { if (d.provider === 'azure') h.openAzure(); else if (d.provider === 'gcp') h.openGke(); else h.openAws(); }
    };
    window.addEventListener('kubepilot:host', onHost);
    return () => window.removeEventListener('kubepilot:host', onHost);
  }, []);

  // ---- document title -------------------------------------------------------
  // View label, the namespace scope for namespaced views, and the current context.
  const title = useMemo(() => {
    const label = byKey[view]?.label || 'K8Board';
    const nsLabel = selectedNamespaces.includes(ALL) ? 'all namespaces' : selectedNamespaces.join(', ');
    const scoped = isResourceView(view) || view === 'events';
    return [label, scoped ? nsLabel : null, authOk ? configStatus.currentContext : null].filter(Boolean).join(' · ') + ' — K8Board';
  }, [view, selectedNamespaces, configStatus.currentContext, authOk]);
  useDocumentTitle(title, { suffix: false });

  // ---- top-bar lead: [ cluster switcher ] [ ◀ ] [ ▶ ] ----------------------
  // Left end of the top bar: the switcher fills the column above the sidebar
  // and the history arrows start where the content column starts. Built here
  // so TopBar stays free of cluster/history logic; memoised so TopBar's
  // React.memo still short-circuits.
  const { contextsInfo, currentContext } = configStatus;
  const topbarLead = useMemo(() => (
    <>
      <ClusterSwitcher contextsInfo={contextsInfo} currentContext={currentContext} open={contextsOpen} onOpen={openContexts} />
      <div className="topbar-hist" role="group" aria-label="History">
        <Tooltip content="Back">
          <button type="button" className="topbar-btn" disabled={!canBack} onClick={back} aria-label="Back"><Icon name="arrowLeft" size={16} /></button>
        </Tooltip>
        <Tooltip content="Forward">
          <button type="button" className="topbar-btn" disabled={!canForward} onClick={forward} aria-label="Forward"><Icon name="arrowRight" size={16} /></button>
        </Tooltip>
      </div>
    </>
  ), [contextsInfo, currentContext, contextsOpen, openContexts, canBack, canForward, back, forward]);

  // ---- Home (the landing page) ---------------------------------------------
  // Not connected: Home (or Preferences) fills the window. Old links to cluster
  // views land on Home until a connection is made.
  const canRemoveCluster = useCallback((ctx) => !(configStatus.demoAvailable && ctx === 'demo-cluster'), [configStatus.demoAvailable]);
  const goDashboard = useCallback(() => navigate('cluster', [], {}), [navigate]);
  const homeElement = (
    <Home
      contexts={configStatus.contexts || []}
      contextsInfo={configStatus.contextsInfo || []}
      lastConnected={configStatus.lastConnected}
      recent={configStatus.recent || []}
      connected={authOk ? configStatus.currentContext : null}
      connecting={switching ? { context: switchTarget } : null}
      onConnect={connect}
      onOpenDashboard={goDashboard}
      onDisconnect={disconnect}
      onRemove={openRemoveCluster}
      canRemove={canRemoveCluster}
      onAddAws={openAws}
      onAddAzure={openAzure}
      onAddGke={openGke}
      onAddLocal={openLocal}
      onOpenPreferences={goPrefs}
    />
  );
  useEffect(() => {
    // While a reload is coming back to its cluster the URL is kept: it is where the user was.
    if (!tokenOk || authOk || switching || resuming || gate.showAuthError || gate.autoRecovering) return;
    if (view !== 'home' && view !== 'preferences') navigate('home', [], {}, { replace: true });
  }, [tokenOk, authOk, switching, resuming, gate.showAuthError, gate.autoRecovering, view, navigate]);

  // ---- render -------------------------------------------------------------
  const { serverError, showConfigModal, showAuthError, checkingAuth, configChecked, autoRecovering } = gate;
  const assistantContext = useMemo(() => ({
    view,
    namespaces: selectedNamespaces,
    selected: selectedKey ? { type: view, namespace: selectedKey.namespace, name: selectedKey.name } : null,
  }), [view, selectedNamespaces, selectedKey]);
  const agentContext = useMemo(() => ({ currentContext: configStatus.currentContext }), [configStatus.currentContext]);
  const linkQuery = useMemo(() => (nsQuery ? { ns: nsQuery } : undefined), [nsQuery]);

  return (
    <div className="app-shell" data-nav={drawer.navState}>
      {/* The desktop app on Windows: the window's title bar, with the menus in it. */}
      {hasTitleBar() && <TitleBar title={title} />}
      <TokenPrompt onSuccess={onTokenSuccess} />

      {tokenOk && authOk && (
        <TopBar
          lead={topbarLead}
          onNotifications={goEvents}
          onConfigureAi={goAiSettings}
          onRefresh={handleRefresh}
          refreshing={refreshing}
          refreshInterval={refreshInterval}
          onSetRefreshInterval={setRefreshInterval}
          onOpenPalette={openPalette}
          navOpen={drawer.open}
          onToggleNav={drawer.toggle}
          navToggleRef={drawer.toggleRef}
        />
      )}

      {tokenOk && serverError && (
        <AuthErrorModal auth={serverError} onRetry={retryAuth} retrying={gate.authRetrying} />
      )}

      {tokenOk && !serverError && showConfigModal && (
        <KubeConfigModal
          defaultPath={configStatus.defaultPath}
          exists={configStatus.exists}
          onSubmit={gate.loadConfigFromPath}
          onAddAws={openAws}
          onAddAzure={openAzure}
          onAddGke={openGke}
          onClose={configStatus.loaded ? closeLocal : undefined}
        />
      )}

      {tokenOk && !serverError && showAuthError && (
        <AuthErrorModal
          auth={gate.authState}
          onRetry={retryAuth}
          retrying={gate.authRetrying}
          contextsInfo={configStatus.contextsInfo}
          currentContext={configStatus.currentContext}
          onAddAzure={openAzure}
          onAddGke={openGke}
          onAddAws={openAws}
          onBack={disconnect}
        />
      )}

      {tokenOk && authOk && <Assistant context={assistantContext} />}

      {cloud?.kind === 'azure' && (
        <AzureIntegration initialLogin={cloud.mode} onClose={closeCloud} onImported={onCloudImported} />
      )}
      {cloud?.kind === 'aws' && (
        <AwsIntegration onClose={closeCloud} onImported={onCloudImported} />
      )}
      {cloud?.kind === 'gke' && (
        <GkeIntegration onClose={closeCloud} onImported={onCloudImported} />
      )}

      {tokenOk && authOk ? (
        <div className="layout-main">
          <Navigation
            ref={drawer.navRef}
            view={view}
            subView={subView}
            linkQuery={linkQuery}
            onNavigate={goView}
            crSelection={crSelection}
            onSelectCustomResource={onSelectCustomResource}
            argocdInstalled={argocdInstalled}
            onOpenPreferences={togglePrefs}
          />
          <div className="nav-backdrop" onClick={drawer.close} aria-hidden="true" />

          <div className="content-col">
            <main id="main" className="app-main" tabIndex={-1} aria-busy={showSwitchOverlay || undefined}>
              {showSwitchOverlay && (
                <LoadingScreen
                  overlay
                  context={switchTarget || configStatus.currentContext}
                  label={switching ? `Connecting to ${switchTarget || configStatus.currentContext}…` : undefined}
                  steps={CONNECT_STEPS}
                  step={connectStep || 'dashboard'}
                  onCancel={switching ? cancelConnect : undefined}
                />
              )}
              <ErrorBoundary resetKey={view} title="This view crashed">
                <NamespaceAccessProvider value={nsAccess}>
                <ViewOutlet
                  view={view}
                  route={route}
                  navigate={navigate}
                  setQuery={setQuery}
                  refreshSignal={refreshSignal}
                  onRefresh={handleRefresh}
                  configStatus={configStatus}
                  theme={theme}
                  onSetTheme={setTheme}
                  namespaces={namespaces}
                  selectedNamespaces={selectedNamespaces}
                  onNamespaceChange={setSelectedNamespaces}
                  allResources={allResources}
                  resources={resources}
                  loading={fanOut.loading}
                  refetching={fanOut.refetching}
                  error={fanOut.error}
                  partialErrors={partialErrors}
                  selectedResource={selectedResource}
                  selectedKey={selectedKey}
                  onSelectResource={onSelectResource}
                  focusNode={focusNode}
                  onFocusHandled={onFocusHandled}
                  crSelection={crSelection}
                  onSelectCustomResource={onSelectCustomResource}
                  subView={subView}
                  onSubViewChange={onSubViewChange}
                  prefSection={prefSection}
                  onPrefSectionChange={onPrefSectionChange}
                  onClosePreferences={closePreferences}
                  onChangeConfig={openLocal}
                  onAddAzure={openAzure}
                  onAddGke={openGke}
                  onAddAws={openAws}
                  onRemoveCluster={openRemoveCluster}
                  onResourceTypeChange={goView}
                  onOpenClusterWide={openClusterWide}
                  home={homeElement}
                  nav={nav}
                  onClusterSummary={onClusterSummary}
                />
                </NamespaceAccessProvider>
              </ErrorBoundary>
            </main>
            <ErrorBoundary title="The agent panel crashed">
              <AgentPanel context={agentContext} />
            </ErrorBoundary>
          </div>
        </div>
      ) : !tokenOk ? (
        <div className="loading-state" />
      ) : !configChecked ? (
        <div className="loading-state">
          <LoadingScreen label="Starting K8Board…" hint="Reading your kubeconfig" />
        </div>
      ) : (switching || checkingAuth || resuming) && !showAuthError ? (
        <div className="loading-state">
          <LoadingScreen
            context={switchTarget || resuming?.context || configStatus.currentContext}
            label={`Connecting to ${switchTarget || resuming?.context || configStatus.currentContext || 'the cluster'}…`}
            hint={autoRecovering ? 'Refreshing credentials…' : undefined}
            steps={CONNECT_STEPS}
            step={checkingAuth || (resuming && !connectStep) ? 'auth' : connectStep}
            onCancel={cancelConnect}
          />
        </div>
      ) : (
        // Not connected: Home (dialogs — kubeconfig, sign-in, server — open above it).
        <div className="home-shell">
          {view === 'preferences' ? (
            <Preferences
              configStatus={configStatus}
              theme={theme}
              onSetTheme={setTheme}
              onChangeConfig={openLocal}
              onAddAzure={openAzure}
              onAddGke={openGke}
              onAddAws={openAws}
              onRemoveCluster={openRemoveCluster}
              section={prefSection}
              onSectionChange={onPrefSectionChange}
              onClose={closePreferences}
            />
          ) : homeElement}
        </div>
      )}

      {tokenOk && authOk && (
        <CommandPalette
          open={paletteOpen}
          onClose={closePalette}
          onNavigate={goView}
          contexts={configStatus.contexts || []}
          currentContext={configStatus.currentContext}
          onSwitchContext={switchContext}
          onOpenContexts={openContexts}
          onOpenPreferences={goPrefs}
          onOpenAbout={openAbout}
          onRefresh={handleRefresh}
          onSetTheme={setTheme}
          argocdInstalled={argocdInstalled}
        />
      )}
      {tokenOk && authOk && (
        <ContextPickerModal
          open={contextsOpen}
          onClose={closeContexts}
          contexts={configStatus.contexts || []}
          contextsInfo={configStatus.contextsInfo}
          currentContext={configStatus.currentContext}
          onChange={switchContext}
          onRemove={fromPicker(openRemoveCluster)}
          canRemove={canRemoveCluster}
          onAddAws={fromPicker(openAws)}
          onAddAzure={fromPicker(openAzure)}
          onAddGke={fromPicker(openGke)}
          onAddLocal={fromPicker(openLocal)}
          onDisconnect={() => { closeContexts(); disconnect(); }}
        />
      )}
      {tokenOk && removeTarget && (
        <RemoveClusterDialog context={removeTarget} onClose={closeRemoveCluster} onRemoved={onClusterRemoved} />
      )}
      <ShortcutsSheet open={shortcutsOpen} onClose={closeShortcuts} />
      {/* Help → Show Release Notes / Check for Updates (desktop Help menu) */}
      {tokenOk && <UpdateDialogs />}
      {tokenOk && <AboutDialog />}
    </div>
  );
}

export default App;
