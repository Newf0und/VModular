import * as monaco from 'monaco-editor';

export interface EditorHostApi {
    listModules(): Promise<string[]>;
    createModule(id: string, name: string, description?: string): Promise<void>;
    listFiles(moduleId: string): Promise<string[]>;
    readFile(moduleId: string, file: string): Promise<string>;
    saveFile(moduleId: string, file: string, content: string, hotLoad: boolean): Promise<void>;
    exportZip(moduleId: string): Promise<{ zipPath: string; sha256: string }>;
}

interface MonacoTsContribution {
    typescriptDefaults?: {
        setCompilerOptions(options: Record<string, unknown>): void;
        addExtraLib(content: string, filePath?: string): { dispose(): void };
    };
    ScriptTarget?: { ES2022: number };
    ModuleKind?: { NodeNext: number };
    ModuleResolutionKind?: { NodeNext: number };
}

const CORE_MODULE_TYPES_DTS = `
export interface ModuleManifest {
    id: string;
    name: string;
    version: string;
    entry: string;
    description?: string;
}

export interface ModuleStorage<T extends Record<string, unknown> = Record<string, unknown>> {
    getAll(): T;
    get<K extends keyof T>(key: K): T[K] | undefined;
    set<K extends keyof T>(key: K, value: T[K]): void;
}

export type EventHandler<TPayload = unknown> = (payload: TPayload) => void | Promise<void>;

export interface EventBus {
    on<T = unknown>(event: string, handler: EventHandler<T>): () => void;
    once<T = unknown>(event: string, handler: EventHandler<T>): () => void;
    emit<T = unknown>(event: string, payload?: T): void;
}

export interface HubContext {
    coreVersion: string;
    paths: { root: string; modules: string; data: string; cache: string };
    bus: EventBus;
    streamerbot: {
        on(eventName: string, cb: (data: unknown) => void): void;
        doAction(action: { id?: string; name?: string }, args?: Record<string, unknown>): Promise<unknown>;
    };
    obs: {
        call(requestType: string, requestData?: Record<string, unknown>): Promise<unknown>;
        on(eventName: string, cb: (data: unknown) => void): void;
    };
    vts: {
        readonly connected: boolean;
        sendRequest(messageType: string, data?: Record<string, unknown>): Promise<unknown>;
    };
    getModuleStorage<T extends Record<string, unknown> = Record<string, unknown>>(
        moduleId?: string,
        defaults?: T
    ): ModuleStorage<T>;
}

export interface StreamModule {
    onLoad(ctx: HubContext): void | Promise<void>;
    onUnload?(): void | Promise<void>;
}
`;

function languageForPath(filePath: string): string {
    if (filePath.endsWith('.ts') || filePath.endsWith('.d.ts')) return 'typescript';
    if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) return 'javascript';
    if (filePath.endsWith('.json')) return 'json';
    if (filePath.endsWith('.css')) return 'css';
    if (filePath.endsWith('.html')) return 'html';
    return 'plaintext';
}

export function mountModuleEditor(container: HTMLElement, host: EditorHostApi): () => void {
    const tsLang = (monaco.languages as unknown as { typescript?: MonacoTsContribution }).typescript;

    tsLang?.typescriptDefaults?.setCompilerOptions({
        target: tsLang.ScriptTarget?.ES2022 ?? 99,
        module: tsLang.ModuleKind?.NodeNext ?? 199,
        moduleResolution: tsLang.ModuleResolutionKind?.NodeNext ?? 199,
        strict: true,
        allowNonTsExtensions: true,
    });

    const typesDisposable = tsLang?.typescriptDefaults?.addExtraLib(
        CORE_MODULE_TYPES_DTS,
        'file:///hub-types.d.ts'
    );

    container.innerHTML = `
    <div style="display:flex;flex-direction:column;height:100%;background:#1e1e1e;color:#e4e4e7;font-family:system-ui,sans-serif;">
    <div style="display:flex;gap:8px;align-items:center;padding:8px 10px;background:#252526;border-bottom:1px solid #333;flex-wrap:wrap;">
    <select id="mod-select" style="background:#1e1e1e;color:#e4e4e7;border:1px solid #444;padding:4px 8px;border-radius:4px;"></select>
    <select id="file-select" style="background:#1e1e1e;color:#e4e4e7;border:1px solid #444;padding:4px 8px;border-radius:4px;"></select>
    <button id="btn-save-run" style="background:#2563eb;color:#fff;border:none;padding:5px 10px;border-radius:4px;cursor:pointer;">Save & Hot-Load</button>
    <button id="btn-export-zip" style="background:#333;color:#e4e4e7;border:1px solid #555;padding:5px 10px;border-radius:4px;cursor:pointer;">Export .ZIP + SHA256</button>
    <span style="margin-left:auto;font-size:12px;color:#9ca3af;">|</span>
    <input id="new-mod-id" placeholder="new-module-id" style="width:130px;background:#1e1e1e;color:#e4e4e7;border:1px solid #444;padding:4px 8px;border-radius:4px;" />
    <input id="new-mod-name" placeholder="Module Name" style="width:140px;background:#1e1e1e;color:#e4e4e7;border:1px solid #444;padding:4px 8px;border-radius:4px;" />
    <button id="btn-create-mod" style="background:#15803d;color:#fff;border:none;padding:5px 10px;border-radius:4px;cursor:pointer;">+ Create Module</button>
    </div>
    <div id="monaco-host" style="flex:1;min-height:0;"></div>
    <div id="editor-status" style="padding:4px 10px;font-size:12px;background:#252526;border-top:1px solid #333;color:#a1a1aa;">Ready</div>
    </div>
    `;

    const editorHostEl = container.querySelector('#monaco-host') as HTMLElement;
    const modSelect = container.querySelector('#mod-select') as HTMLSelectElement;
    const fileSelect = container.querySelector('#file-select') as HTMLSelectElement;
    const saveRunBtn = container.querySelector('#btn-save-run') as HTMLButtonElement;
    const exportZipBtn = container.querySelector('#btn-export-zip') as HTMLButtonElement;
    const createModBtn = container.querySelector('#btn-create-mod') as HTMLButtonElement;
    const newModIdInput = container.querySelector('#new-mod-id') as HTMLInputElement;
    const newModNameInput = container.querySelector('#new-mod-name') as HTMLInputElement;
    const statusEl = container.querySelector('#editor-status') as HTMLElement;

    const editor = monaco.editor.create(editorHostEl, {
        value: '',
        language: 'typescript',
        theme: 'vs-dark',
        automaticLayout: true,
        minimap: { enabled: true },
        fontSize: 13,
        tabSize: 2,
    });

    const setStatus = (msg: string) => {
        statusEl.textContent = msg;
    };

    let currentModule = '';
    let currentFile = '';

    const openFileModel = async (moduleId: string, file: string) => {
        currentFile = file;
        const content = await host.readFile(moduleId, file);
        const model = monaco.editor.createModel(
            content,
            languageForPath(file),
                                                monaco.Uri.parse(`file:///modules/${moduleId}/${file}`)
        );
        const prevModel = editor.getModel();
        editor.setModel(model);
        prevModel?.dispose();
        setStatus(`Editing ${moduleId}/${file}`);
    };

    const loadFilesForModule = async (moduleId: string) => {
        currentModule = moduleId;
        const files = await host.listFiles(moduleId);
        fileSelect.innerHTML = files.map((f) => `<option value="${f}">${f}</option>`).join('');
        if (files.length > 0) {
            const targetFile = files.includes('index.ts') ? 'index.ts' : files[0];
            fileSelect.value = targetFile;
            await openFileModel(moduleId, targetFile);
        }
    };

    const refreshModules = async (selectId?: string) => {
        const mods = await host.listModules();
        modSelect.innerHTML = mods.map((m) => `<option value="${m}">${m}</option>`).join('');
        if (mods.length > 0) {
            const target = selectId && mods.includes(selectId) ? selectId : mods[0];
            modSelect.value = target;
            await loadFilesForModule(target);
        }
    };

    const doSave = async (hotLoad: boolean) => {
        if (!currentModule || !currentFile) return;
        await host.saveFile(currentModule, currentFile, editor.getValue(), hotLoad);
        setStatus(
            hotLoad
            ? `Saved & hot-loaded ${currentModule}/${currentFile}`
            : `Saved ${currentModule}/${currentFile}`
        );
    };

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        void doSave(true);
    });

    modSelect.addEventListener('change', () => void loadFilesForModule(modSelect.value));
    fileSelect.addEventListener('change', () => void openFileModel(currentModule, fileSelect.value));
    saveRunBtn.addEventListener('click', () => void doSave(true));

    createModBtn.addEventListener('click', async () => {
        const id = newModIdInput.value.trim();
        const name = newModNameInput.value.trim() || id;
        if (!id) return;
        await host.createModule(id, name);
        newModIdInput.value = '';
        newModNameInput.value = '';
        await refreshModules(id);
        setStatus(`Created module scaffold "${id}"`);
    });

    exportZipBtn.addEventListener('click', async () => {
        if (!currentModule) return;
        const res = await host.exportZip(currentModule);
        setStatus(`Exported ${res.zipPath} | SHA-256: ${res.sha256}`);
    });

    void refreshModules();

    return () => {
        typesDisposable?.dispose();
        editor.getModel()?.dispose();
        editor.dispose();
    };
}
