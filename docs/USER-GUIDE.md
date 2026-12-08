# K8Board — User & Release Guide

This guide covers three things: **running and using the application**, **developing it locally**, and **producing a new release version** (desktop installers and the Docker image).

Current version: `1.2.0` (see the `VERSION` file). Node.js **22 or newer** is required to build or run from source.

---

## Part 1 — Running the application

### 1.1 What you need

| To do this | You need |
|---|---|
| Browse a real cluster | A working kubeconfig (`~/.kube/config` or `KUBECONFIG`). Nothing else: every read and action (apply, delete, scale, restart, Argo CD sync) goes through the Kubernetes API. |
| Import an EKS or AKS cluster | An AWS or Azure account with access to the cluster — **Add cluster** signs you in and writes the kubeconfig; no `aws`/`az` CLI needed. |
| Pod shell / port-forward | `kubectl` on `PATH` — the only two features that need it. `GET /api/config/capabilities` reports whether it was found. |
| Security Center image scans | Nothing extra: the Docker image includes Trivy; the desktop app and source builds download it on first use (pinned version, checksum-verified) into `~/.config/kubepilot/bin`. K8Board runs Trivy with its anonymous usage data and update checks off (`TRIVY_DISABLE_TELEMETRY`, `TRIVY_SKIP_VERSION_CHECK`). |
| AI assistant | Any OpenAI-compatible endpoint (OpenAI, Azure OpenAI, Ollama, LM Studio, vLLM, LiteLLM…). |

### 1.2 Three ways to run it

**A. Desktop app (recommended for laptops)**

Download the installer for your OS from the [K8Board Releases](https://github.com/jaychandra1/K8Board/releases) page (`K8Board-macos.dmg` for Apple Silicon, `K8Board-windows.exe`, `K8Board-linux.AppImage` or `.deb`) and open it.

The desktop app generates a fresh random access token every launch, starts its backend on a free local port, and opens the UI already logged in. There is nothing to configure.

Builds are ad-hoc signed, so on first launch: macOS → right-click → **Open**; Windows SmartScreen → **More info → Run anyway**.

**B. From source (single port)**

```bash
npm ci --ignore-scripts
npm rebuild node-pty
npm ci --prefix client
npm run build
npm start
```

The server prints a **login URL** at boot:

```
K8Board listening on http://127.0.0.1:3001  —  open http://127.0.0.1:3001/#token=<token>
```

Open that exact URL. The UI moves the token from the URL into session storage and removes it from the address bar. If you open `http://127.0.0.1:3001` without the token, the UI shows a **Connect** dialog where you can paste it.

The token is generated once and saved to `~/.config/kubepilot/token` (mode `0600`), so it stays the same across restarts unless you set `K8BOARD_TOKEN` yourself.

**C. Docker**

```bash
docker run --rm -p 127.0.0.1:8080:3001 \
  -v "$HOME/.kube:/home/node/.kube:ro" \
  ghcr.io/jaychandra1/k8board:latest
```

Get the token from the container log:

```bash
docker logs <container> 2>&1 | grep token=
```

Then open `http://localhost:8080/#token=<token>`. To use a fixed token instead, pass `-e K8BOARD_TOKEN=<at least 16 characters>`.

Keep the port published on `127.0.0.1`. If you must expose it on a network, put an authenticating reverse proxy in front and add the proxy's hostname to `ALLOWED_HOSTS` and its origin to `ALLOWED_ORIGINS` (see §1.9), otherwise requests through another hostname are refused with HTTP 421.

### 1.3 First run: Home, then Connect

**K8Board opens on Home** (`#/home`) and connects to nothing at startup. It reads your kubeconfig and its own settings, nothing more. There's no sign-in, no Kubernetes API call and no resource loading, so it opens quickly even when clusters are offline or misconfigured.

**Home lists:**
- **Last connected:** the cluster you used last, with a **Connect** button.
- **Clusters:** every context in your kubeconfig, the most recently used first, then by name. Each has **Connect** and **Remove** (shown on hover). Use the search box to filter.
- **Badges, read from local files only:** **Signed out of AWS** or **AWS session expired**, from the AWS token cache.
- **Add cluster:** **AWS EKS**, **Azure AKS** or a **kubeconfig file**. With no kubeconfig at all, Home says so and offers the same choices.

**Connect** shows its steps, with a **Cancel** button:
1. reading the kubeconfig entry;
2. signing in to the cluster (its credential helper runs now, never before);
3. loading the cluster summary.

It then opens the **Dashboard** (`#/cluster`), and resource lists load as you open their views.

**If the sign-in fails,** the connection dialog explains why (expired token, unreachable API server, TLS error, missing auth plugin) and offers a fix. For an expired AWS session that's **Sign in with AWS**, which reconnects by itself once you're signed in. The dialog is only about the cluster you're connecting to. **Retry** tries again, and **Back to clusters** returns to Home to pick or add another cluster.

**Leaving a cluster:** **Disconnect** in the Switch cluster window returns to Home, and stops any background work for that cluster.

Switching clusters happens from **one place**: the **cluster button** at the left end of the top bar (it shows the current cluster, above the sidebar, with the back/forward arrows right beside it). It opens the **Switch cluster** window — also reached from **Clusters → Switch Cluster…** in the desktop app, and from `⌘K` / `Ctrl+K` → *Switch cluster…* (or type a cluster's name there). The window is laid out as:

1. a **search box** and **every cluster**, grouped by provider, with a check on the connected one — click one (or `↑`/`↓` and Enter) to connect to it. The list scrolls inside the window, so it reads the same with 4 clusters or 40. The bin on a row removes that cluster from your kubeconfig (it asks first);
2. **Add a cluster** — one row: **AWS EKS**, **Azure AKS**, **Google GKE**, **Kubeconfig**. Each opens its own dialog in the window's place; closing that dialog (Cancel, or when it has finished) brings the Switch cluster window back;
3. **Disconnect**, next to the name of the cluster you are connected to.

After a switch the app returns to the **Dashboard** of the new cluster (the selection and namespace filter are cleared) behind the loading screen until the new cluster's summary is in — never longer than about 8 seconds, after which the view shows its own loading placeholders. Clusters can't be pinned: the window lists them all, and Home puts the ones you used last first.

### 1.4 Getting around

- **Sidebar** — the K8Board brand, version and the Preferences gear at the top; then four sections: **Overview** (Dashboard, Nodes, Namespaces, Topology); **Resources** (Workloads — Overview, Pods, Deployments, StatefulSets, DaemonSets, ReplicaSets, Jobs, CronJobs… — then Network, Storage, Config); **Operations** (Events, Helm, Access Control); **Integrations** (Argo CD when installed, Security Center), followed by Custom Resources. Every item is a real link, so keyboard navigation, middle-click and "open in new tab" work.
- **Cluster button** — at the left end of the top bar, with the current cluster's name (hover it for the full name when it is cut short). It opens the Switch cluster window (see §1.3); Enter, Space or ↓ open it from the keyboard.
- **Title bar (desktop app on Windows)** — one slim bar at the top of the window holds the app icon, the menus (**View**, **Clusters**, **Window**, **Help**) and the window title, with the minimise, maximise and close buttons at its right end. It takes the place of the separate title bar and menu row, and the menus and their shortcuts (`Ctrl+R`, `Ctrl+Shift+R`, `F11`…) work as before. macOS and Linux keep their native menus.
- **Landing page** — **Home** (`#/home`, the clusters to connect to) opens on start. The **Dashboard** (`#/cluster`) opens after every connection. It covers the whole cluster (every namespace):
  - **Top row:** nodes, CPU, memory, pods (with how many are failing) and namespaces.
  - **Health and capacity:** node health, pod health and cluster capacity. A pod counts as failing when a container is crash-looping, can't pull its image, was OOM-killed and so on, even though its phase still says "Running".
  - **Workloads:** deployments, statefulsets, daemonsets, jobs, cronjobs and services, each with how many aren't ready or have failed.
  - **Links:** the nodes, pods and namespaces cards and every workload tile open their list across all namespaces.
  - **Old links:** `#/overview` (the workloads overview it replaces) opens the Dashboard.
- **Command palette** — `⌘K` (`Ctrl+K` on Windows/Linux), or the `⌘ K` button in the toolbar, jumps to any view, switches context (the same contexts as the top-bar cluster selector), refreshes, opens Preferences or changes the theme. Type to filter, arrows to move, Enter to run.
- **Back / Forward** — the ◀ ▶ arrows next to the cluster selector in the top bar and your browser's back/forward both work, because every view has a URL:

  | URL | Opens |
  |---|---|
  | `#/cluster` (or no hash) | Dashboard — the landing page |
  | `#/overview` | Opens the Dashboard (old links to the workloads overview) |
  | `#/pod?ns=default,shop` | Pods filtered to two namespaces |
  | `#/pod/default/my-pod-abc` | Pods list with the detail drawer open on that pod |
  | `#/deployment?q=api` | Deployments with the search box pre-filled |
  | `#/nodes/node-1` | Node detail |
  | `#/persistentVolume/pv-data` | Cluster-scoped resource (no namespace segment) |
  | `#/argocd/applications`, `#/security/vulnerabilities`, `#/preferences/mcp` | Sub-views |

  Refreshing the page keeps you where you were. You can bookmark or share these links.

- **Namespace filter** — the "All namespaces" control at the top of resource views is a multi-select; the choice is kept in the URL (`?ns=`).
- **Search** — press `/` to focus the search box of the current view.
- **Auto-refresh** — the toolbar shows the interval (1 min by default). Click it to change or to refresh now. Refreshing never wipes your selection, scroll position or open panels.
- **Theme** — Preferences → Kubernetes, or the palette (Theme: Dark / Light / System). The chosen theme is applied before the first paint, so there is no flash.

### 1.5 Working with resources

Every resource view is a sortable table (click a header or press Enter on it). Rows are keyboard-operable:

| Key | Action |
|---|---|
| `↑` `↓` `Home` `End` | Move between rows |
| `Enter` / `Space` | Open the detail drawer |
| `Shift+F10` or the Context-Menu key | Open the row's action menu |
| `Esc` | Close the drawer / menu / dialog |

**Create resources from manifests.** Every resource page has a **Create** button that opens **Apply manifests**, the in-app `kubectl apply -f`. Paste one or more YAML documents (separated by `---`), **Open files…** or drag `.yaml`/`.yml`/`.json` files onto the editor, or start from an example (Deployment, Service, ConfigMap, Namespace). Pick the **namespace for manifests without one** (defaults to the namespace you are viewing), then **Validate (dry run)** — the API server checks and admits everything but changes nothing — and **Apply**, which asks you to confirm and names the cluster. Each document is listed with its result; a rejected one shows the API server's reason (RBAC, validation, admission webhooks) while the others still apply, like kubectl. A malformed file applies nothing.

Each row also has an always-visible **Actions** button (`⋯`). Actions available per kind:

- **Details** — drawer with status, labels, annotations, containers, owner and cross-links (namespace → node → pod → owner are all links). Pods show live CPU/memory charts. ConfigMap data is shown; **Secret values are masked until you click Reveal** on a specific key, and can be copied.
- **Logs** — per-container or merged streams, timestamps, regex/case-sensitive search with match navigation, tail size (200 / 1,000 / 5,000 / 20,000 lines), follow mode, download.
  Open them from the **logs icon** next to a pod's or deployment's name (or the row menu / details drawer). For a deployment, the **Pod** picker shows **All pods** — up to 10 replicas merged by time, each line prefixed with its pod — or one replica.
  **Full screen** (the expand icon beside Follow, in the YAML and terminal toolbars, and at the right of the panel's tab strip) spreads the whole bottom panel over the content area — tab strip first, so you can switch between open logs, YAML and terminal tabs; the sidebar and top bar stay put. The same button (**Minimize**) or `Esc` puts it back.
- **Terminal** — a real TTY into the container (`kubectl exec -it`). The container needs a shell (distroless images will not work).
- **Events** (the bell in the details drawer, or *View events* in the row menu) — what happened to this object lately, and to what it owns (a Deployment's ReplicaSets and Pods…): All / Warnings, a search, and **Open in Events** for the same events on the Events page.
- **Edit YAML** — edit and apply. `⌘S` / `Ctrl+S` applies; you are asked to confirm because this writes to the cluster, and closing with unsaved changes asks first.
- **Scale** — integer 0–10,000.
- **Rollout restart**.
- **Delete** — two-step confirmation; bulk deletes require typing `delete`.
- **Port-forward** (Services) — forward a service port to `localhost` (ports 1–65,535; privileged ports warn). Active forwards are listed with a Stop button.

**The dock.** Logs, terminals, YAML and events open as tabs in a panel at the bottom of the page, so several can be open at once. It spans the full width; a details drawer that is open stays above it, and working in the dock does not close the drawer. **Drag the dock's top edge** to make it taller or shorter (or focus the edge and use `↑` / `↓`; double-click or `Enter` returns to the default); the height is remembered. The expand icon at the right of the tab strip is full screen, and the × beside it closes every tab.

Select several rows with the checkboxes to run **bulk Restart / Delete** from the bar that appears (both require confirmation).

### 1.6 Other views

- **Nodes** — capacity, allocatable, conditions, pods on the node with live metrics (needs `metrics-server` in the cluster; otherwise metrics show `—`).
- **Topology** — pan/zoom graph of workloads, services, ingress, config and storage. Keyboard: focus the canvas, arrows to pan, `+`/`-` to zoom; a **List view** toggle gives the same data as a table.
- **Helm** — releases decoded from their release Secrets (the `helm` binary is not needed), with values and rendered manifest.
- **Access Control** — roles, bindings and service accounts.
- **Custom Resources** — a lazy-loaded tree of CRDs → instances (arrow keys expand/collapse), with YAML detail.
- **Argo CD** (auto-detected) — dashboard, applications with sync/health filters, resource tree, history, projects, application sets, repositories, clusters. Sync, Refresh and Delete ask for confirmation; cascade delete requires typing the app name.
- **Security Center** — image CVEs, configuration and RBAC checks, exposed secrets. Reads Trivy Operator reports if present, otherwise runs Trivy (downloaded on first use, see §1.1). Start a scan from the Scan panel; progress is announced and polled while the view is visible.
  **Download a report** to share with the team that owns an image, a resource or a role: open it, then the **download icon** in the drawer's header (next to ×):
  - **PDF report** (desktop app): A4, page numbers, ready to attach to an email or ticket.
  - **HTML report**: one self-contained file that opens in any browser (print it to save a PDF from the browser version).
  - **CSV spreadsheet**: one row per finding, for Excel or a Jira import.

  The reports carry no product name or logo. A resource (Resources tab) gets a **configuration audit report** and a role (Roles tab) an **RBAC assessment report**: an executive summary with the overall risk, the resource's details, what to change for each failed check, a card for each critical and high one (every finding, the check's description and how to fix it), the full table and an appendix. An image gets a **vulnerability report**, below.

  The report always holds **every** finding, whatever the drawer is filtered to: an executive summary with the overall risk and the counts per severity, image details, recommended actions with the full package-upgrade list, a detail card for each critical and high CVE (description, CVSS score and vector, published date, references), the complete findings table, exposed secrets (where, never the value), what changed since the previous version, and an appendix on severity ratings and how the scan was done. Account IDs, IP addresses and internal host names are masked, as in the app; the image digest still identifies it exactly. The file is named after the image, e.g. `vulnerability-report_bo-backend_release-359_2026-11-05.pdf`.
- **Events** — cluster or namespace events with links to the involved objects. Title, count and every filter (namespace, workload, All / Warnings, search) are in one header row.
- **Namespaces** — the cluster's namespaces. **Create** asks for a name and creates it. A row's menu has **Delete…**: two confirmations, the second with the namespace's name typed, because everything in the namespace goes with it; the namespace shows as *Terminating* until Kubernetes has emptied it. `default`, `kube-system`, `kube-public` and `kube-node-lease` cannot be deleted.

### 1.7 Keyboard shortcuts

Press `?` anywhere (outside an input) to open the shortcuts sheet.

| Shortcut | Action |
|---|---|
| `⌘K` / `Ctrl+K` | Command palette |
| `?` | Shortcuts sheet |
| `/` | Focus search |
| `Esc` | Close the topmost panel, menu or dialog |
| `↑ ↓ Home End`, `Enter`, `Shift+F10` | Table navigation and actions |
| `⌘S` / `Ctrl+S` | Apply in the YAML editor |

### 1.8 Preferences

Open Preferences from the sidebar gear or the palette. Sections: **General** (theme, refresh), **Kubernetes** (kubeconfig path, reload), **Cloud Integrations** (AWS / Azure sign-in), **External Tools** (which AI coding agent to launch), **AI Assistant**, **MCP Server**, **About**.

**AI Assistant (built-in).** Enter an OpenAI-compatible base URL, API key and model in Preferences → AI Assistant, or set `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` before starting. The assistant is read-only: it inspects the cluster through tools and streams its answer. Secret object values and secret-looking environment values are redacted before anything leaves the app. Link-local/metadata addresses are refused as endpoints; local endpoints such as Ollama are allowed.

**AI coding agents.** The app detects Claude Code, GitHub Copilot CLI, Gemini CLI, Codex and opencode on your `PATH` and can open them in a docked terminal (or an external terminal on macOS/Linux) with a temporary kubeconfig pinned to the current context. Only detected, known agents can be launched.

**MCP Server.** The app is also an MCP server so external agents can inspect (and, if you enable it, change) the cluster. Preferences → MCP Server shows ready-to-copy snippets. Read tools are always on; **write tools are off by default** and enforced by the server, not just hidden. Toggle **Write access** there (reconnect the agent afterwards).

HTTP transport (recommended while the app runs):

```bash
claude mcp add --transport http k8board http://127.0.0.1:3001/mcp \
  --header "Authorization: Bearer <token>"
```

Stdio bridge (for agents that launch a command):

```json
{
  "mcpServers": {
    "k8board": {
      "command": "node",
      "args": ["/absolute/path/to/k8board/mcp-stdio.js"],
      "env": { "MCP_API_BASE": "http://127.0.0.1:3001", "MCP_API_TOKEN": "<token>" }
    }
  }
}
```

**Cloud onboarding.** Preferences → Cloud Integrations (or **Add cluster** on the connect screen):

- **AWS EKS** — sign in with IAM Identity Center (SSO), access keys or an assumed role; discover clusters across accounts and regions; import them. SSO sign-ins are saved as a refreshable `sso-session` in `~/.aws/config`, so they renew on their own until your Identity Center session ends (see §1.12).
- **Azure AKS** — sign in through your system browser (works with Conditional Access) or the `az` CLI; discover across subscriptions; import.

Imported contexts are merged into your kubeconfig. The existing file is **backed up** (`config.k8board-backup-<timestamp>`) before the first write of a session, written atomically with mode `0600`, and never overwritten if it cannot be parsed. Imported clusters authenticate at runtime through bundled token helpers, so `aws`, `az` and `kubelogin` are not needed afterwards. The kubeconfig `exec` entry runs `K8Board --token-helper eks|azure …` (the desktop app re-enters its own binary in a CLI mode) or `node eks-token.js …` / `node azure-token.js …` when running from source or Docker; `kubectl` works with the same entry. Entries written by an older build, or pointing at an app binary that has since moved or been renamed, are **repaired automatically** the next time the kubeconfig is loaded (a backup is taken first, one log line per repaired user). If your AWS SSO session has expired, the connect screen says so and offers **Sign in with AWS SSO**, which reopens the AWS flow. After you sign in, the cluster list confirms the account and role you signed in as and marks each cluster: **Uses this sign-in** (already added — it reconnects with the refreshed session, nothing to do), **Added** with a checkbox (added with other credentials — select it to switch it to this sign-in), or **Name in use** (a different cluster already has that name; it is never overwritten). With nothing selected the button is **Done**, which reconnects and closes.

### 1.9 Configuration reference

| Variable | Purpose | Default |
|---|---|---|
| `K8BOARD_TOKEN` | Bearer token for `/api/*`, `/mcp` and `/ws/exec` | generated → `~/.config/kubepilot/token` |
| `KUBECONFIG` | Kubeconfig path(s) | `~/.kube/config` |
| `KUBECONFIG_DIRS` | Extra directories from which "Load kubeconfig" may read | — |
| `PORT` | Backend port | `3001` |
| `HOST` | Bind interface | `127.0.0.1` (Docker: `0.0.0.0`) |
| `ALLOWED_HOSTS` | Extra `Host` values accepted (e.g. `k8board.internal:8080`) | — |
| `ALLOWED_ORIGINS` | Extra browser origins allowed to call the API | — |
| `TRUST_PROXY` | Set `1` behind a reverse proxy so rate limiting sees client IPs | — |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Assistant endpoint | — |
| `MCP_ALLOW_WRITE` | Initial default for MCP write tools | `0` |
| `MCP_API_BASE`, `MCP_API_TOKEN` | Used by the stdio bridge | `http://127.0.0.1:3001`, token file |
| `LOG_LEVEL` | `debug` `info` `warn` `error` | `info` |
| `TRIVY_VERSION` | Pin or `latest` for on-demand Trivy download | `0.77.0` |

App data lives in `~/.config/kubepilot` (token, assistant config, scan cache). On Windows the desktop app encrypts the secrets it keeps there, the Azure sign-in (`azure-auth.json`) and the AI provider API key (`config.json`), with a per-user key protected by Windows DPAPI (`secret.key`); copied to another machine or account they cannot be opened, and you simply sign in again. AWS credentials stay in the standard `~/.aws` files, which the AWS CLI and SDK read directly. Logs are JSON lines on stdout; the request log never contains query strings, headers or tokens.

### 1.10 Troubleshooting

| Symptom | Fix |
|---|---|
| "Unauthorized" / Connect dialog | Open the full login URL printed at boot, or paste the token. |
| HTTP 421 Misdirected request | You used a hostname the server does not know. Add it to `ALLOWED_HOSTS`. |
| "No kubeconfig loaded" | Create `~/.kube/config` or set `KUBECONFIG`. |
| Metrics show `—` | Install `metrics-server` in the cluster. |
| Terminal will not open | The container has no shell, or `kubectl` is not on `PATH` (the terminal and port-forward are the only features that need it; the error says `kubectl_required`). Install it from <https://kubernetes.io/docs/tasks/tools/>, then `GET /api/config/capabilities?refresh=1`. |
| "kubectl is required for the pod terminal and port-forward" | Same fix. Everything else keeps working without `kubectl`. |
| Helm view empty | The cluster has no Helm-managed releases (v3 Secrets storage). |
| "All namespaces" slow the first time | One request per namespace; results are cached. Pick a namespace for faster loads. |
| Port 3001 in use | Set `PORT=<other>` (the desktop app picks a free port automatically). |
| Check for Updates: "Unable to check for updates" | K8Board's own backend didn't answer; choose **Try Again**. The check itself never fails this way: on Windows, if the Microsoft Store can't be reached, the dialog offers **Open Microsoft Store** instead (§1.11). |

### 1.11 Release notes and updates (desktop app)

**Help → Show Release Notes** (every platform; also **What's new** in Help → About K8Board) lists the features added in each version, the one you are running first. The notes are part of the app (`release-notes.json`, next to `VERSION`): nothing is fetched, so they open offline, and the dialog has no link out of the app. Versions newer than the one you run are not listed.

**Windows: updates come from the Microsoft Store.** K8Board for Windows is distributed through the Store, which installs new versions automatically. **Help → Check for Updates** asks the Microsoft Store which version of K8Board it has (one request to the Store's public catalog, carrying K8Board's Store ID and nothing about you or your clusters) and says either that you are up to date or that a newer version is in the Store, with both version numbers and **Open Microsoft Store** (K8Board's Store page, which shows **Update**). K8Board downloads and installs nothing itself. If the Store can't be reached, the dialog simply offers **Open Microsoft Store**. This applies to every Windows copy, including one installed from an older installer.

**macOS and Linux** (not yet offered for download) have no store behind them, so they have no **Check for Updates** item and K8Board asks nobody. To update such a copy, install a newer version the way you installed that one.

K8Board downloads and installs no update itself on any platform, and holds no address of a release server. Each check is logged on stdout (`update check started`, `update not available`, `update available in the Microsoft Store`).

### 1.12 AWS sign-in and expired sessions

**Sessions renew on their own.** When you sign in to IAM Identity Center (from *Add cluster → AWS EKS* or the "AWS session expired" dialog), K8Board stores the login exactly like `aws configure sso`: an `[sso-session]` block in `~/.aws/config`, its token in `~/.aws/sso/cache/`, and a refresh token. The AWS SDK — and therefore K8Board's EKS token helper, the AWS CLI and kubectl — renews the short-lived access token from it without a browser. K8Board keeps the session of the cluster you have open renewed before it runs out (at launch and every 5 minutes); other clusters' sessions are renewed when you open them, not in the background. You only sign in again when the Identity Center session itself ends; how long that lasts is set by your AWS administrator (IAM Identity Center → Settings → Authentication → session duration; 8 hours by default).

**When a session has ended**, the startup dialog shows the cluster (provider, account, role, when it ended) with **Sign in with AWS**:

- In the desktop app this opens a K8Board page in your browser with one button, **Continue to AWS**. AWS then opens in a small window: approve the request there and K8Board reconnects by itself — nothing to type. The small window and the page both close on their own, and K8Board comes back to the front. (A browser lets a page close only a window that the page itself opened, which is why AWS opens in its own window. If your browser blocks pop-up windows, AWS opens in the same tab instead, and that tab stays open afterwards. The sign-in uses a one-time `http://127.0.0.1:<port>/oauth/callback` redirect, the AWS CLI's default flow.)
- **Use a sign-in code instead** shows a code to confirm on the AWS page — the right choice if the browser can't reach this machine, and what a K8Board *server* always uses.
- Nothing starts on its own: you can instead pick any other cluster from the list (grouped by provider — AWS, Azure, GKE, on-prem…), or use **Add cluster** for AWS EKS, Azure AKS, Google GKE or a kubeconfig file (on-prem, kind…).

**One sign-in per AWS account.** IAM Identity Center signs you in at an access portal (start URL), and AWS lets that one sign-in reach every account and role you're assigned. K8Board doesn't use it that way: each AWS account has its own stored sign-in (its own `[sso-session kubepilot-<portal>-<account id>]` in `~/.aws/config`, with its own token, expiry and sign-out), and a sign-in is used only for the account it was made for. Signing in for a dev account therefore never signs in a prod account, although both use the same portal. Clusters in the same account share that account's sign-in, whatever their role. There is nothing to mark or configure: it is how every account works.

- You sign in once per account. Your browser usually still remembers you at the portal, so the second and later sign-ins are one click on **Allow**.
- The separation is K8Board's: AWS itself doesn't limit a portal token to one account. K8Board stores each token for its account and never uses it for another, but hard limits (who may reach which account, for how long) are set in IAM Identity Center.
- **After updating from an earlier version**, accounts that shared a sign-in each need one fresh sign-in: the old shared token is removed, not copied. `~/.aws/config` is backed up first.
- **Adding clusters** (*Add cluster → AWS EKS*): the sign-in is stored for the account you import from, and only for it. You enter just the start URL; K8Board finds the region of IAM Identity Center itself, and accepts a portal address pasted without `/start`.

**Signing out** (Preferences → Cloud Integrations → *AWS sign-ins*). There is one card per account (account IDs and the portal address are masked) with its status and clusters. The status is one of:
- *Signed in until …*
- *Renews when you open one of its clusters*: the hour-long token has run out, but a renewal token is stored. K8Board doesn't renew it until you open one of its clusters, so whether AWS still accepts it is only known then.
- *Expired — sign in when you open one of its clusters*: AWS refused the renewal (your IAM Identity Center session ended), or the renewal token's registration has run out.
- *Not signed in — sign in when you open one of its clusters*: no token is stored.

- **Sign out** removes that account's stored token from this computer, so its clusters ask you to sign in again; other accounts stay signed in. If you're on one of its clusters, the sign-in dialog opens straight away. It doesn't end your browser's AWS access portal session or sign-ins on other machines.
- It asks first and says what it will do; `~/.aws/config` is backed up before K8Board first changes it.

**When a sign-in ends while K8Board is open** (signed out, or the Identity Center session is over), the cluster's requests stop and the "AWS session expired" dialog opens. You don't have to wait for pages to time out or restart the app.

**Removing a cluster** (cluster switcher → **Remove "<cluster>"…**, or Preferences → Kubernetes → **Remove**) takes it out of your kubeconfig file, for kubectl too. That's different from signing out. The confirmation lists exactly what goes: the cluster, plus its credentials and server entries unless another cluster uses them. The file is backed up first (`config.k8board-backup-<time>`). Its AWS profile is kept unless you tick the box, which is only offered when no other cluster uses that profile.

**Your own AWS CLI profiles.** K8Board splits only the sign-ins it created. A cluster whose AWS profile uses a session you made with `aws configure sso`, or the older format (`sso_start_url` / `sso_region` inside the profile), keeps signing in the way you set it up, so several accounts can still share that sign-in. Its card under *AWS sign-ins* says so and offers **Use one sign-in per account**: the profiles of its clusters then move to their own account's session (account, role, region, comments and other settings are kept; your session stays in the file), each account asks for one sign-in, and the AWS CLI no longer shares its sign-in with those profiles. Before K8Board first changes `~/.aws/config` it saves a copy next to it (`config.k8board-backup-<time>`). Tools from before late 2022 (AWS CLI v1, old SDKs) don't understand `sso-session`; current AWS CLI v2, SDKs and Terraform do.

### 1.13 Access to part of a cluster (a Role in one namespace)

Many people are given a `Role` in one or two namespaces and nothing cluster-wide: QA may read pods and restart deployments in `qaenv`, and that is all. K8Board works with that as it is; the cluster needs no extra permission for it.

**As that user.** After you connect, the Dashboard says *You have access to part of this cluster* instead of a summary (you can't see nodes or every namespace). Such a sign-in usually can't list the cluster's namespaces either, and Kubernetes has no way to ask "which namespaces are mine?", so you tell K8Board once:

- Type the namespace's name under **Add your namespace** and choose **Add**. For several, type them with commas between (`qaenv, stage, team-b`). K8Board asks the cluster what you may do in each; a name you have nothing in (a typo, another team's namespace) is refused, with the reason under the field, and the others are added all the same.
- Given access to another namespace later? Add it the same way at any time: from the namespace picker of any list, from **Namespaces**, or from the Dashboard (*Add another namespace*).
- The namespace is remembered for that cluster. It is in the namespace picker of every list from then on (*All my namespaces* means the ones you added), you can add more from the picker, and **Namespaces** lists them with *Remove from my namespaces* in each row's menu.
- If your kubeconfig context names a namespace, that one is there without adding it.

In your namespace, the kinds your Role covers list and work as usual. A kind it doesn't cover says **No access to services** (for example) and who to ask; an action it doesn't cover answers in one sentence, such as *You don't have permission to scale deployments in namespace qaenv.* Pages about the whole cluster (Nodes, Events when your Role has no `events`) say **No access** the same way. None of this is an error, and nothing needs retrying.

**As the administrator.** A Role like this is enough for K8Board:

```yaml
rules:
- apiGroups: [""]
  resources: ["pods", "configmaps", "secrets"]
  verbs: ["get", "list", "watch"]
- apiGroups: [""]
  resources: ["pods/log"]
  verbs: ["get"]
- apiGroups: ["apps"]
  resources: ["deployments", "replicasets"]
  verbs: ["get", "list", "watch"]
```

Add verbs for what the user should change (`patch` on `deployments` is what **Restart** needs: it sends the same one-annotation patch as `kubectl rollout restart`). Two optional additions make more of the app useful:

- `events` (`get`, `list`, `watch`) in the namespace, for the Events page and "View events";
- a `ClusterRole` with `get`, `list` on `namespaces`, bound to the group, if you want the user to see the namespace list instead of typing a name. They then see every namespace's *name*; a namespace they have no Role in shows **No access**.

### 1.14 Google GKE clusters

*Add cluster → Google GKE* (Home, the cluster menu, Preferences → Cloud Integrations, or the **Clusters** menu) finds your GKE clusters and adds the ones you choose to your kubeconfig.

- **It uses your gcloud sign-in.** K8Board has no Google sign-in of its own, so the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) (`gcloud`) must be installed. **Sign in with Google** runs `gcloud auth login`, which opens your browser; if you are already signed in to gcloud, the clusters are listed straight away. With several gcloud accounts you choose which one to use (account names are shown masked).
- **What is asked of Google:** which projects the account can see (Cloud Resource Manager) and each project's clusters (Kubernetes Engine API), with gcloud's short-lived access token. A project where the Kubernetes Engine API is off, or where you may not list clusters, is skipped and counted. The token is never stored or logged.
- **No extra plugin.** The kubeconfig entries K8Board writes use K8Board's own token helper, which asks gcloud for a token: `gke-gcloud-auth-plugin` is not needed, and kubectl in any terminal works with the same entries. One Google sign-in covers every project the account can reach; Google ties sign-ins to the person, not the project.
- A cluster whose name another cluster in your kubeconfig already has is shown as *Name in use* and is not added. A **Private** cluster has no public endpoint: connect to its network (VPN) to reach it.
- In Docker or on a server, `gcloud` must be installed there and signed in (`gcloud auth login` or a service account) for this to work.

---

## Part 2 — Developing

### 2.1 Setup

```bash
git clone <repo> k8board && cd k8board
npm ci --ignore-scripts        # never runs third-party lifecycle scripts
npm rebuild node-pty           # the one native addon (Linux has no prebuild)
npm ci --prefix client
```

`.nvmrc` pins Node 22 and `.npmrc` enforces it.

### 2.2 Everyday commands

| Command | What it does |
|---|---|
| `npm run dev` | Backend on :3001 plus Vite dev server on :3000 with hot reload. Open the login URL printed by the backend but on port 3000 (`http://localhost:3000/#token=…`). |
| `npm start` | Backend serving the built UI on :3001. |
| `npm test` | Backend tests (Node test runner, with coverage): auth, host allowlist, validation, HTTP contract, MCP gate, redaction, PTY. |
| `npm run test:client` | Client tests (Vitest + Testing Library): hooks, UI kit, routing, views. |
| `npm run lint` | ESLint (flat config; hook-dependency mistakes are errors). |
| `npm run format` / `format:write` | Prettier check / write. |
| `npm run build` | Syncs the version into all manifests, then builds the client into `client/dist`. |

CI runs lint, both test suites, the build, the dependency audit (`npm run audit:gate`), CodeQL, a Docker build with a smoke test, and a Trivy scan of the image on every pull request and push to `main`, on Linux, macOS and Windows.

### 2.3 Where things live

| Path | Contents |
|---|---|
| `server.js` | Express backend: routes, WebSocket shell, MCP endpoint |
| `lib/` | `auth.mjs` (token, host allowlist, origin guard), `validate.mjs`, `kubectl.mjs` (safe argv wrapper), `cache.mjs`, `logger.mjs`, `http-errors.mjs` |
| `assistant.js`, `mcp.js`, `mcp-stdio.js` | AI assistant, MCP tools, stdio bridge |
| `aws-eks.js`, `azure-aks.js`, `eks-token.js`, `azure-token.js` | Cloud onboarding and runtime token helpers |
| `trivy-scan.js` | Security scanning (Trivy Operator reports or an on-demand Trivy download) |
| `demo.js` | Synthetic in-memory cluster used as a test fixture (only with `K8BOARD_DEMO=1`; never shown in the app) |
| `client/src/` | React app: `App.jsx`, `components/shell/` (routing, auth gate, fan-out), `components/ui/` (Modal, DataTable, Menu, …), `lib/` (api, format, status, kinds), `hooks/` |
| `electron/` | Desktop shell (`main.cjs`), fuses and signing (`after-pack.cjs`) |
| `test/`, `client/src/**/*.test.*` | Test suites |
| `.github/workflows/` | `ci.yml`, `release.yml` (actions pinned to commit SHAs; Dependabot bumps them) |
| `Dockerfile`, `.dockerignore` | Multi-stage image with pinned, checksum-verified `kubectl`, `kubelogin`, `trivy` |

Conventions: ESM everywhere except `electron/*.cjs`; validate every external input with `lib/validate.mjs` before it reaches `kubectl` or the API; return errors as JSON `{ error, code }`; log through `lib/logger.mjs`; never log tokens, kubeconfig contents or Secret data; update `CHANGELOG.md` under **Unreleased** with every behaviour change.

---

## Part 3 — Producing a new version

Versions follow **Semantic Versioning**: patch for fixes (`1.2.0 → 1.2.1`), minor for features (`→ 1.3.0`), major for breaking changes (`→ 2.0.0`). The single source of truth is the `VERSION` file; everything else is derived from it.

### 3.1 Release checklist

1. **Make sure `main` is green.** All CI jobs must pass on the commit you intend to release.

2. **Bump the version everywhere with one command:**

   ```bash
   node scripts/sync-version.mjs 1.2.0
   ```

   This writes `VERSION`, both `package.json` files, both lockfiles and the Dockerfile's `ARG APP_VERSION`. Running it without an argument re-propagates whatever `VERSION` contains (the `build` script does this automatically).

3. **Update `CHANGELOG.md`.** Rename the `## [Unreleased]` section to `## [1.2.0] – 2026-MM-DD` and start a fresh empty `Unreleased` above it. Keep the Keep-a-Changelog headings (Added / Changed / Fixed / Security).

4. **Commit and tag.** The tag must be exactly `v` + the contents of `VERSION`:

   ```bash
   git add -A
   git commit -m "Release 1.2.0"
   git tag v1.2.0
   git push origin main v1.2.0
   ```

5. **Watch the Build & Release workflow** (GitHub → Actions → *Build & Release*). It runs these jobs in order:

   | Job | What happens |
   |---|---|
   | **Verify tag == VERSION, main and green CI** | Fails immediately if the tag and `VERSION` disagree, if a manual run was started from a branch other than `main`, or if the commit isn't on `main`. It then requires a successful **CI** run (lint, tests, `npm audit`, CodeQL, Trivy, gitleaks) for that exact commit, and waits for one that's still running. |
   | **Build** (macOS arm64, Windows x64, Linux x64) | `npm ci`, tests, `npm run dist` → installers uploaded as artifacts. |
   | **Publish GitHub Release** | Waits for approval on the `release` environment, then generates `SHA256SUMS.txt` and a CycloneDX SBOM. Publishes on the public [jaychandra1/K8Board](https://github.com/jaychandra1/K8Board) repo with a short-lived **GitHub App** token when the repository variable `RELEASE_APP_CLIENT_ID` and the `release` environment secret `RELEASE_APP_PRIVATE_KEY` are set (an App installed only on that repo, with Contents: read & write). Without them it falls back to the `RELEASE_TOKEN` secret (a fine-grained PAT with the same scope) and warns. The job fails with a clear error when neither is set. |
   | **Docker image (amd64 / arm64)** → **Publish Docker image (GHCR)** | Also gated by the `release` environment. Each architecture builds on its own native runner (`ubuntu-24.04` and `ubuntu-24.04-arm` — no QEMU emulation) and is pushed by digest; the publish job then tags one multi-arch image `ghcr.io/jaychandra1/k8board:v1.2.0`, `:1.2` and `:latest`, and signs it with **cosign** (keyless, Sigstore). |

   When the workflow pauses, a reviewer on the `release` environment approves it in the Actions UI. Nothing is published before that approval, and a release in progress is never cancelled by a newer run.

6. **Verify the release.** Download one installer and check it against `SHA256SUMS.txt`; pull the image and hit `/healthz`:

   ```bash
   sha256sum -c SHA256SUMS.txt --ignore-missing
   docker run --rm -p 127.0.0.1:8080:3001 ghcr.io/jaychandra1/k8board:v1.2.0
   curl http://127.0.0.1:8080/healthz
   ```

   Check the image signature (keyless, so there's no key to fetch; the identity is the source repository's release workflow):

   ```bash
   cosign verify ghcr.io/jaychandra1/k8board:v1.2.0 --certificate-oidc-issuer https://token.actions.githubusercontent.com --certificate-identity-regexp '^https://github.com/jaychandra1/k8dashboard/.github/workflows/release.yml@refs/'
   ```

**Manual trigger.** Actions → *Build & Release* → *Run workflow* is accepted only from `main`; it releases whatever `VERSION` says, and the tag `v<VERSION>` must already exist.

### 3.2 Building installers locally (without CI)

```bash
npm run dist          # current OS: downloads+verifies Trivy, builds the UI, packages → release/
npm run app:pack      # macOS only: unpacked .app in release/ for quick testing
npm run app           # run the Electron shell against the current source
```

**The backend is bundled in the desktop package.** `electron/after-pack.cjs` runs `scripts/bundle-backend.mjs` (rolldown, from the client's dependencies): `server.js`, the token helpers and `mcp-stdio.js` each become one file with their libraries, and `node_modules` keeps only `node-pty`. The app is then about 220 files instead of about 5,000, which is what makes Windows updates quick. Docker and source checkouts run the sources. To run the backend tests against a bundled app folder (e.g. `release/win-unpacked/resources/app`): `K8BOARD_TEST_APP_DIR=<folder> npm test`; `test/backend-bundle.test.mjs` checks the bundles on every CI run.

Outputs in `release/`: `K8Board-macos.dmg` (Apple Silicon), `K8Board-windows.exe` (NSIS), `K8Board-linux.AppImage` and `K8Board-linux.deb`. Packaging for macOS requires a Mac; Windows requires Windows (or Wine), Linux requires Linux. Builds are ad-hoc signed; to notarize, obtain a Developer ID, set `hardenedRuntime: true` in `package.json` (the entitlements file is already in `build/`) and provide signing credentials.

### 3.3 Building the Docker image locally

```bash
docker build --no-cache-filter runtime -t k8board:dev .
docker run --rm -p 127.0.0.1:8080:3001 -e K8BOARD_TOKEN=local-dev-token-1234 \
  -v "$HOME/.kube:/home/node/.kube:ro" k8board:dev
```

The image is multi-stage: the client is built, production dependencies are installed with `--ignore-scripts`, and `kubectl` and `trivy` are downloaded at pinned versions and verified against their published SHA256 checksums. `kubelogin` is compiled from its tagged source with a patched Go and fixed modules (its latest release binary has fixed vulnerabilities); the source and modules are verified against the Go checksum database. The last stage upgrades Alpine's packages; `--no-cache-filter runtime` makes Docker run that again instead of reusing a cached copy with older packages (CI and release builds do the same). CI fails on any fixable HIGH or CRITICAL vulnerability in the image unless `.trivyignore.yaml` lists it, scoped to one binary, with a reason and an expiry date. The container runs as the unprivileged `node` user and exposes a `HEALTHCHECK` on `/healthz`.

### 3.4 Bumping pinned tools and dependencies

- **kubectl / kubelogin / trivy** — edit the `ARG`s at the top of the `Dockerfile`; keep `TRIVY_VERSION` equal to the constant in `scripts/fetch-trivy.mjs` and in `trivy-scan.js`, and `KUBECTL_VERSION` equal to the one in `run.sh`. The checksum verification will fail the build if a download does not match. When a kubelogin release ships the modules in `KUBELOGIN_MODULE_FIXES`, drop that list (or return to the release binary). When you bump a tool, remove its entries from `.trivyignore.yaml` that the new version fixes.
- **Base image** — the `node:22-alpine` digest is pinned; Dependabot opens a PR when a new digest is published.
- **The Go that compiles kubelogin** — `GO_IMAGE` in the `Dockerfile`, pinned by digest. When Go fixes a standard-library vulnerability, move it to the patched release (`docker buildx imagetools inspect golang:<version>-alpine` prints the multi-arch digest): kubelogin is the one Go binary built here, so that is all it takes for it. `kubectl` and `trivy` are upstream release binaries and only change when their projects publish a build with the fixed Go.
- **The image scan (CI)** — the gate fails on any HIGH or CRITICAL vulnerability that has a fix. It runs the newest Trivy: keep `version:` on the *Scan image with Trivy* step equal to `TRIVY_VERSION` (a test checks it), so the action's older default never scans the image. Fix a finding by bumping a pin. Only when no fixed release exists yet does it go in `.trivyignore.yaml` — scoped to the one binary, with the reason and an expiry date, after which CI fails on it again.
- **npm packages and GitHub Actions** — Dependabot opens weekly PRs (root, `client/`, workflows). Actions are pinned to commit SHAs; merge the Dependabot PR rather than editing the SHA by hand.
- After any bump: `npm ci --ignore-scripts && npm rebuild node-pty && npm test && npm run test:client && npm run lint`.

### 3.5 Updates and release signing

The app has no updater of its own: Windows copies are updated by the Microsoft Store (submit each version in Partner Center, see `docs/store/MICROSOFT-STORE.md`), and Help → Check for Updates only compares the running version with the Store's (§1.11). Nothing in the app reads the GitHub release, so its tag, asset names and notes matter only to people who download from the release page.

The release job still publishes `SHA256SUMS.txt` and its Ed25519 signature `SHA256SUMS.txt.sig` (`scripts/sign-release.mjs`, with the private key in the `release` environment and the public key in `lib/updater/keys.mjs`), so a downloaded installer can be checked. The workflow refuses to build without a listed key and to publish with a key that isn't listed.

**What's new.** Help → Show Release Notes reads `release-notes.json`. Write what is new under its `"next"` entry while you build it; `npm run version:sync <version>` gives that entry the version and the day's date, and a test fails when a version has no notes.

Automated tests (`test/updater.test.mjs`, `test/store-updates.test.mjs`, `test/release-notes.test.mjs`, `client/src/components/UpdateDialogs.test.jsx`) use a stand-in for the Microsoft Store; they contact nobody.

### 3.6 Hotfix flow

1. Branch from the release tag: `git checkout -b hotfix/1.2.1 v1.2.0`.
2. Fix, add a test, update `CHANGELOG.md`.
3. `node scripts/sync-version.mjs 1.2.1`, commit, open a PR to `main`, merge.
4. Tag the merged commit `v1.2.1` and push the tag; the workflow does the rest.

---

## Appendix — Security model in one paragraph

Every API call, the MCP endpoint and the shell WebSocket require a bearer token; only `/healthz` and `/api/version` are public. The server accepts only `localhost`, `127.0.0.1`, `[::1]` (plus `ALLOWED_HOSTS`) as the `Host` header, so a malicious website cannot reach it through DNS rebinding, and cross-origin requests are refused. Every namespace, kind, name, container and port is validated before it reaches `kubectl`, and user values are always placed after a `--` separator. Credentials and kubeconfigs are written atomically with owner-only permissions after a backup. The desktop app sandboxes its renderer, pins navigation to its own backend, passes an allow-listed environment to the backend and ships with Electron fuses. Releases are built from a tag that must match `VERSION`, gated by an approval environment, and published to [jaychandra1/K8Board](https://github.com/jaychandra1/K8Board) with checksums and an SBOM. Report vulnerabilities as described in `SECURITY.md`.
