import { createDockview, themeAbyss } from 'dockview';
import 'dockview/dist/styles/dockview.css';
import { mountModuleEditor, type EditorHostApi } from './module-editor.js';
import { mountModuleStore, type StoreModuleEntry } from './module-store.js';

interface HubBridge {
    bus?: {
        emit(event: string, payload?: unknown): void;
    };
    getModuleStorage?(
        moduleId: string,
        defaults?: Record<string, unknown>
    ): {
        getAll(): Record<string, unknown>;
        set(key: string, value: unknown): void;
    };
}

function getHubBridge(): HubBridge {
    const w = window as unknown as {
        __STREAMER_HUB__?: HubBridge;
        hub?: HubBridge;
    };
    return w.__STREAMER_HUB__ ?? w.hub ?? {};
}

const installedStoreModules = new Map<string, StoreModuleEntry>();

const mockHost: EditorHostApi = {
    async listModules() {
        return ['hello-test', ...installedStoreModules.keys()];
    },
    async createModule() {},
    async listFiles(moduleId) {
        const storeMod = installedStoreModules.get(moduleId);
        if (storeMod?.files && Object.keys(storeMod.files).length > 0) {
            return Object.keys(storeMod.files);
        }
        return ['manifest.json', 'index.ts'];
    },
    async readFile(moduleId, file) {
        const storeMod = installedStoreModules.get(moduleId);
        if (storeMod?.files && file in storeMod.files) {
            return storeMod.files[file];
        }
        return file === 'manifest.json'
        ? JSON.stringify({ id: moduleId, name: moduleId, version: '0.1.0', entry: 'index.js' }, null, 2)
        : 'const mod = { onLoad() {} };\nexport default mod;\n';
    },
    async saveFile() {},
    async exportZip(moduleId) {
        return { zipPath: `cache/exports/${moduleId}-0.1.0.zip`, sha256: 'dev-preview' };
    },
};

function mountTtsManager(container: HTMLElement, entry: StoreModuleEntry): () => void {
    const hub = getHubBridge();
    const storage = hub.getModuleStorage?.('tts', {
        voice: 'CA Female (Clara)',
                                           speakMode: 'Chat + Events',
                                           nameMode: 'Always',
                                           skipCommands: true,
                                           customAbbreviations: {},
    });

    const saved = storage?.getAll() ?? {};
    const initialVoice = typeof saved.voice === 'string' ? saved.voice : 'CA Female (Clara)';
    const initialSpeakMode =
    typeof saved.speakMode === 'string' ? saved.speakMode : 'Chat + Events';
    const initialNameMode = typeof saved.nameMode === 'string' ? saved.nameMode : 'Always';
    const initialSkipCommands =
    typeof saved.skipCommands === 'boolean' ? saved.skipCommands : true;

    container.innerHTML = `
    <div style="padding:14px;display:flex;flex-direction:column;gap:12px;font-family:system-ui,sans-serif;color:#e4e4e7;height:100%;overflow-y:auto;box-sizing:border-box;">
    <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #333;padding-bottom:8px;">
    <div>
    <div style="font-size:15px;font-weight:600;color:#FFD1DC;">${entry.name}</div>
    <div style="font-size:11px;color:#a1a1aa;">id: ${entry.id} • v${entry.version ?? '0.1.0'}</div>
    </div>
    <span style="font-size:11px;padding:2px 8px;border-radius:999px;background:#27272a;color:#FFD1DC;">Active</span>
    </div>

    <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
    <span>Voice</span>
    <select id="tts-voice" style="background:#18181b;color:#e4e4e7;border:1px solid #3f3f46;padding:6px 8px;border-radius:4px;">
    <option value="CA Female (Clara)">CA Female (Clara)</option>
    <option value="CA Male (Liam)">CA Male (Liam)</option>
    <option value="US Female (Jenny)">US Female (Jenny)</option>
    <option value="US Male (Guy)">US Male (Guy)</option>
    <option value="UK Female (Sonia)">UK Female (Sonia)</option>
    <option value="UK Male (Ryan)">UK Male (Ryan)</option>
    </select>
    </label>

    <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
    <span>Speak Mode</span>
    <select id="tts-speak-mode" style="background:#18181b;color:#e4e4e7;border:1px solid #3f3f46;padding:6px 8px;border-radius:4px;">
    <option value="Chat + Events">Chat + Events</option>
    <option value="Events Only">Events Only</option>
    <option value="Chat Only">Chat Only</option>
    </select>
    </label>

    <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
    <span>Name Mode</span>
    <select id="tts-name-mode" style="background:#18181b;color:#e4e4e7;border:1px solid #3f3f46;padding:6px 8px;border-radius:4px;">
    <option value="Always">Always</option>
    <option value="Start of Block">Start of Block</option>
    <option value="Never">Never</option>
    </select>
    </label>

    <label style="display:flex;align-items:center;gap:8px;font-size:12px;cursor:pointer;">
    <input type="checkbox" id="tts-skip-commands" />
    <span>Skip chat commands starting with !</span>
    </label>

    <div style="display:flex;gap:8px;align-items:center;">
    <input id="tts-test-text" value="Hello from TTS!" style="flex:1;background:#18181b;color:#e4e4e7;border:1px solid #3f3f46;padding:6px 8px;border-radius:4px;font-size:12px;" />
    <button id="tts-test-btn" style="background:#FF69B4;color:#18181b;font-weight:600;border:none;padding:6px 12px;border-radius:4px;cursor:pointer;font-size:12px;">Test Speak</button>
    </div>

    <div id="tts-status" style="font-size:11px;color:#a1a1aa;">Ready</div>
    </div>
    `;

    const voiceSel = container.querySelector('#tts-voice') as HTMLSelectElement;
    const speakModeSel = container.querySelector('#tts-speak-mode') as HTMLSelectElement;
    const nameModeSel = container.querySelector('#tts-name-mode') as HTMLSelectElement;
    const skipCmdChk = container.querySelector('#tts-skip-commands') as HTMLInputElement;
    const testInput = container.querySelector('#tts-test-text') as HTMLInputElement;
    const testBtn = container.querySelector('#tts-test-btn') as HTMLButtonElement;
    const statusEl = container.querySelector('#tts-status') as HTMLElement;

    voiceSel.value = initialVoice;
    speakModeSel.value = initialSpeakMode;
    nameModeSel.value = initialNameMode;
    skipCmdChk.checked = initialSkipCommands;

    const pushConfig = () => {
        const patch = {
            voice: voiceSel.value,
            speakMode: speakModeSel.value,
            nameMode: nameModeSel.value,
            skipCommands: skipCmdChk.checked,
        };
        storage?.set('voice', patch.voice);
        storage?.set('speakMode', patch.speakMode);
        storage?.set('nameMode', patch.nameMode);
        storage?.set('skipCommands', patch.skipCommands);
        hub.bus?.emit('tts:set-config', patch);
        statusEl.textContent = `Updated (${patch.voice} • ${patch.speakMode} • ${patch.nameMode})`;
    };

    voiceSel.addEventListener('change', pushConfig);
    speakModeSel.addEventListener('change', pushConfig);
    nameModeSel.addEventListener('change', pushConfig);
    skipCmdChk.addEventListener('change', pushConfig);

    testBtn.addEventListener('click', () => {
        const text = testInput.value.trim();
        if (!text) return;
        hub.bus?.emit('tts:say', { text });
        statusEl.textContent = `Queued: "${text}"`;
    });

    return () => {};
}

const hostEl = document.getElementById('dock-host')!;
const api = createDockview(hostEl, {
    theme: themeAbyss,
    proportionalLayout: false,
    disableFloatingGroups: true,
    createComponent(options) {
        const el = document.createElement('div');
        el.style.height = '100%';
        let cleanup: (() => void) | undefined;

        return {
            element: el,
            init() {
                try {
                    if (options.name === 'editor') {
                        cleanup = mountModuleEditor(el, mockHost);
                    } else if (options.name === 'store') {
                        cleanup = mountModuleStore(el, {
                            async installModule(entry) {
                                installedStoreModules.set(entry.id, entry);
                            },
                            manageModule(entry) {
                                const panelId = `manage-${entry.id}`;
                                const existing = api.getPanel(panelId);
                                if (existing) {
                                    existing.focus();
                                    return;
                                }
                                api.addPanel({
                                    id: panelId,
                                    component: 'module-manager',
                                    title: `Manage: ${entry.name}`,
                                    params: { entry },
                                    position: { referencePanel: editorPanel, direction: 'within' },
                                });
                            },
                        });
                    } else if (options.name === 'module-manager') {
                        const entry = (options.params as { entry?: StoreModuleEntry } | undefined)?.entry;
                        if (entry?.id === 'tts') {
                            cleanup = mountTtsManager(el, entry);
                        } else {
                            const title = entry?.name ?? options.title ?? options.id;
                            el.innerHTML = `<div style="padding:14px;font-family:system-ui,sans-serif;">Managing <strong>${title}</strong></div>`;
                        }
                    } else {
                        const label =
                        options.title ??
                        (options.params as { title?: string } | undefined)?.title ??
                        options.id;
                        el.innerHTML = `<div style="padding:14px;font-family:system-ui,sans-serif;">${label}</div>`;
                    }
                } catch (err) {
                    el.innerHTML = `<pre style="padding:12px;color:#fda4af;white-space:pre-wrap;">${String(err)}</pre>`;
                    console.error(err);
                }
            },
            dispose() {
                cleanup?.();
            },
        };
    },
});

const editorPanel = api.addPanel({
    id: 'editor',
    component: 'editor',
    title: 'Module Editor',
});

api.addPanel({
    id: 'store',
    component: 'store',
    title: 'Module Store',
    initialWidth: 320,
    position: { referencePanel: editorPanel, direction: 'right' },
});

const floatToggle = document.getElementById('float-toggle') as HTMLInputElement;
floatToggle.addEventListener('change', () => {
    api.updateOptions({ disableFloatingGroups: !floatToggle.checked });
});
