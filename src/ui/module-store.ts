export interface StoreModuleEntry {
    id: string;
    name: string;
    version?: string;
    description?: string;
    author?: string;
    path: string;
    manifest?: Record<string, unknown>;
    files?: Record<string, string>;
}

export interface StoreHostApi {
    installModule?(entry: StoreModuleEntry): Promise<void>;
    manageModule?(entry: StoreModuleEntry): Promise<void> | void;
    onModuleInstalled?(moduleId: string): void;
}

interface GitHubContentItem {
    name: string;
    path: string;
    type: 'file' | 'dir';
    download_url: string | null;
}

const REPO_OWNER = 'Newf0und';
const REPO_NAME = 'VModular';
const STORE_BRANCH = 'Store';
const API_BASE = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/contents`;
const RAW_BASE = `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/${STORE_BRANCH}`;

async function fetchJson<T>(url: string): Promise<T> {
    const res = await fetch(url, {
        headers: { Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) {
        throw new Error(`Request failed (${res.status}) for ${url}`);
    }
    return (await res.json()) as T;
}

async function fetchText(url: string): Promise<string> {
    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`Failed to fetch file (${res.status}) from ${url}`);
    }
    return res.text();
}

async function loadFolderModule(dir: GitHubContentItem): Promise<StoreModuleEntry | null> {
    const contents = await fetchJson<GitHubContentItem[]>(
        `${API_BASE}/${encodeURIComponent(dir.path)}?ref=${STORE_BRANCH}`
    );

    const fileItems = contents.filter((item) => item.type === 'file' && item.download_url);
    const manifestItem = fileItems.find((f) => f.name === 'manifest.json');

    let manifest: Record<string, unknown> = {};
    if (manifestItem) {
        const rawManifest = await fetchText(`${RAW_BASE}/${manifestItem.path}`);
        manifest = JSON.parse(rawManifest) as Record<string, unknown>;
    }

    const files: Record<string, string> = {};
    for (const file of fileItems) {
        if (file.download_url) {
            files[file.name] = await fetchText(file.download_url);
        }
    }

    const id = typeof manifest.id === 'string' && manifest.id.trim() ? manifest.id : dir.name;
    const name = typeof manifest.name === 'string' && manifest.name.trim() ? manifest.name : id;
    const version = typeof manifest.version === 'string' ? manifest.version : undefined;
    const description =
    typeof manifest.description === 'string' ? manifest.description : undefined;
    const author = typeof manifest.author === 'string' ? manifest.author : undefined;

    return {
        id,
        name,
        version,
        description,
        author,
        path: dir.path,
        manifest,
        files,
    };
}

export async function fetchStoreModules(): Promise<StoreModuleEntry[]> {
    const rootItems = await fetchJson<GitHubContentItem[]>(`${API_BASE}?ref=${STORE_BRANCH}`);

    const catalogCandidate = rootItems.find(
        (item) =>
        item.type === 'file' &&
        ['index.json', 'registry.json', 'modules.json', 'store.json'].includes(item.name)
    );

    if (catalogCandidate) {
        const rawCatalog = await fetchText(`${RAW_BASE}/${catalogCandidate.path}`);
        const parsed = JSON.parse(rawCatalog) as
        | StoreModuleEntry[]
        | { modules?: StoreModuleEntry[] };
        const list = Array.isArray(parsed) ? parsed : parsed.modules ?? [];
        if (list.length > 0) {
            return list.map((m, idx) => ({
                ...m,
                id: m.id || `module-${idx + 1}`,
                name: m.name || m.id || `Module ${idx + 1}`,
                path: m.path || m.id || `module-${idx + 1}`,
            }));
        }
    }

    const dirs = rootItems.filter((item) => item.type === 'dir');
    const loaded = await Promise.all(
        dirs.map(async (dir) => {
            try {
                return await loadFolderModule(dir);
            } catch {
                return null;
            }
        })
    );

    return loaded.filter((entry): entry is StoreModuleEntry => entry !== null);
}

export function mountModuleStore(
    container: HTMLElement,
    host: StoreHostApi = {}
): () => void {
    container.innerHTML = `
    <div style="display:flex;flex-direction:column;height:100%;background:#1e1e1e;color:#e4e4e7;font-family:system-ui,sans-serif;">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;background:#252526;border-bottom:1px solid #333;">
    <div style="display:flex;align-items:center;gap:8px;">
    <strong style="font-size:13px;color:#FFD1DC;">VModular Store</strong>
    <span style="font-size:11px;padding:2px 6px;border-radius:999px;background:#322830;color:#FF69B4;">branch: Store</span>
    </div>
    <button id="btn-refresh-store" style="background:#333;color:#e4e4e7;border:1px solid #555;padding:4px 10px;border-radius:4px;cursor:pointer;font-size:12px;">Refresh</button>
    </div>
    <div id="store-search-bar" style="padding:8px 12px;border-bottom:1px solid #2d2d30;background:#1f1f23;">
    <input id="store-filter" placeholder="Filter modules..." style="width:100%;box-sizing:border-box;background:#18181b;color:#e4e4e7;border:1px solid #3f3f46;padding:6px 10px;border-radius:4px;font-size:12px;" />
    </div>
    <div id="store-list" style="flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:10px;">
    <div style="color:#a1a1aa;font-size:13px;">Loading modules from Store branch...</div>
    </div>
    <div id="store-status" style="padding:5px 12px;font-size:12px;background:#252526;border-top:1px solid #333;color:#a1a1aa;">Idle</div>
    </div>
    `;

    const listEl = container.querySelector('#store-list') as HTMLElement;
    const statusEl = container.querySelector('#store-status') as HTMLElement;
    const filterInput = container.querySelector('#store-filter') as HTMLInputElement;
    const refreshBtn = container.querySelector('#btn-refresh-store') as HTMLButtonElement;

    let allModules: StoreModuleEntry[] = [];
    let disposed = false;

    const setStatus = (msg: string) => {
        if (!disposed) statusEl.textContent = msg;
    };

        const renderList = () => {
            const query = filterInput.value.trim().toLowerCase();
            const filtered = query
            ? allModules.filter(
                (m) =>
                m.name.toLowerCase().includes(query) ||
                m.id.toLowerCase().includes(query) ||
                (m.description ?? '').toLowerCase().includes(query)
            )
            : allModules;

            if (filtered.length === 0) {
                listEl.innerHTML = `<div style="color:#a1a1aa;font-size:13px;">No modules found on the Store branch.</div>`;
                return;
            }

            listEl.innerHTML = '';
            for (const mod of filtered) {
                const card = document.createElement('div');
                card.style.cssText =
                'background:#252526;border:1px solid #38383d;border-radius:6px;padding:12px;display:flex;flex-direction:column;gap:8px;';

                const header = document.createElement('div');
                header.style.cssText = 'display:flex;align-items:baseline;justify-content:space-between;gap:8px;';

                const title = document.createElement('div');
                title.style.cssText = 'font-weight:600;font-size:14px;color:#FFD1DC;';
                title.textContent = mod.name;

                const meta = document.createElement('div');
                meta.style.cssText = 'font-size:11px;color:#a1a1aa;';
                meta.textContent = [mod.id, mod.version ? `v${mod.version}` : null].filter(Boolean).join(' • ');

                header.append(title, meta);

                const desc = document.createElement('div');
                desc.style.cssText = 'font-size:12px;color:#d4d4d8;line-height:1.4;';
                desc.textContent = mod.description || 'No description provided.';

                const actions = document.createElement('div');
                actions.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:2px;';

                const fileCount = Object.keys(mod.files ?? {}).length;
                const info = document.createElement('span');
                info.style.cssText = 'font-size:11px;color:#9ca3af;';
                info.textContent = fileCount > 0 ? `${fileCount} files` : mod.path;

                const btnGroup = document.createElement('div');
                btnGroup.style.cssText = 'display:flex;align-items:center;gap:6px;';

                const manageBtn = document.createElement('button');
                manageBtn.textContent = 'Manage';
                manageBtn.style.cssText =
                'background:#333;color:#FFD1DC;border:1px solid #555;font-weight:600;padding:5px 10px;border-radius:4px;cursor:pointer;font-size:12px;';

                manageBtn.addEventListener('click', async () => {
                    manageBtn.disabled = true;
                    try {
                        if (host.installModule) {
                            await host.installModule(mod);
                        }
                        await host.manageModule?.(mod);
                        setStatus(`Managing "${mod.name}"`);
                    } catch (err) {
                        setStatus(`Error: ${err instanceof Error ? err.message : String(err)}`);
                    } finally {
                        manageBtn.disabled = false;
                    }
                });

                const installBtn = document.createElement('button');
                installBtn.textContent = host.installModule ? 'Install Module' : 'Inspect';
                installBtn.style.cssText =
                'background:#FF69B4;color:#18181b;font-weight:600;border:none;padding:5px 10px;border-radius:4px;cursor:pointer;font-size:12px;';

                installBtn.addEventListener('click', async () => {
                    installBtn.disabled = true;
                    try {
                        if (host.installModule) {
                            await host.installModule(mod);
                            host.onModuleInstalled?.(mod.id);
                            setStatus(`Installed "${mod.id}" from Store`);
                        } else {
                            setStatus(`Loaded "${mod.id}" (${fileCount} files)`);
                        }
                    } catch (err) {
                        setStatus(`Error: ${err instanceof Error ? err.message : String(err)}`);
                    } finally {
                        installBtn.disabled = false;
                    }
                });

                btnGroup.append(manageBtn, installBtn);
                actions.append(info, btnGroup);
                card.append(header, desc, actions);
                listEl.appendChild(card);
            }
        };

        const loadModules = async () => {
            setStatus('Fetching Store branch...');
            listEl.innerHTML = `<div style="color:#a1a1aa;font-size:13px;">Loading modules from Store branch...</div>`;
            try {
                allModules = await fetchStoreModules();
                if (disposed) return;
                renderList();
                setStatus(`Loaded ${allModules.length} module(s) from Store`);
            } catch (err) {
                if (disposed) return;
                const message = err instanceof Error ? err.message : String(err);
                listEl.innerHTML = `<div style="color:#fda4af;font-size:12px;white-space:pre-wrap;">${message}</div>`;
                setStatus('Failed to load Store');
            }
        };

        filterInput.addEventListener('input', renderList);
        refreshBtn.addEventListener('click', () => void loadModules());

        void loadModules();

        return () => {
            disposed = true;
        };
}
