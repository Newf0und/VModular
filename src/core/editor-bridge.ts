import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import * as esbuild from 'esbuild';
import type { ModuleManager } from './loader.js';
import type { ModuleManifest } from './types.js';

export class ModuleEditorBridge {
    constructor(
        private readonly modulesDir: string,
            private readonly cacheDir: string,
                private readonly loader: ModuleManager
    ) {}

    private resolveModulePath(moduleId: string, relFile?: string): string {
        const safeId = moduleId.replace(/[^a-zA-Z0-9_-]/g, '');
        const modRoot = path.resolve(this.modulesDir, safeId);
        if (!modRoot.startsWith(path.resolve(this.modulesDir) + path.sep) && modRoot !== path.resolve(this.modulesDir)) {
            throw new Error('Invalid module id');
        }
        if (!relFile) return modRoot;

        const target = path.resolve(modRoot, relFile);
        if (!target.startsWith(modRoot + path.sep)) {
            throw new Error('Blocked path outside module directory');
        }
        return target;
    }

    public async compileModule(moduleId: string): Promise<void> {
        const modDir = this.resolveModulePath(moduleId);
        const tsEntry = path.join(modDir, 'index.ts');
        const jsOut = path.join(modDir, 'index.js');

        if (!fs.existsSync(tsEntry)) return;

        await esbuild.build({
            entryPoints: [tsEntry],
            outfile: jsOut,
            bundle: false,
            format: 'esm',
                platform: 'node',
                target: 'node22',
        });
    }

    public async createModuleScaffold(
        id: string,
        name: string,
        description = 'Custom StreamerCompanion module'
    ): Promise<ModuleManifest> {
        const cleanId = id.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
        const modDir = this.resolveModulePath(cleanId);
        fs.mkdirSync(modDir, { recursive: true });

        const manifest: ModuleManifest = {
            id: cleanId,
            name: name.trim() || cleanId,
            version: '0.1.0',
            entry: 'index.js',
            description,
        };

        const starterSource = `const mod = {
            onLoad(ctx) {
                const storage = ctx.getModuleStorage('${cleanId}', { count: 0 });

                ctx.bus.on('streamerbot:chat', (payload) => {
                    const next = (storage.get('count') ?? 0) + 1;
                    storage.set('count', next);
                    console.log('[${cleanId}] Chat event #' + next, payload);
                });
            },

            onUnload() {
                console.log('[${cleanId}] Unloaded');
            },
        };

        export default mod;
        `;

        fs.writeFileSync(path.join(modDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
        fs.writeFileSync(path.join(modDir, 'index.ts'), starterSource, 'utf8');
        await this.compileModule(cleanId);
        return manifest;
    }

    public listFiles(moduleId: string): string[] {
        const root = this.resolveModulePath(moduleId);
        if (!fs.existsSync(root)) return [];

        const results: string[] = [];
        const walk = (dir: string, prefix = '') => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
                if (entry.isDirectory()) {
                    walk(path.join(dir, entry.name), rel);
                } else {
                    results.push(rel);
                }
            }
        };
        walk(root);
        return results.sort();
    }

    public readFile(moduleId: string, relFile: string): string {
        const filePath = this.resolveModulePath(moduleId, relFile);
        return fs.readFileSync(filePath, 'utf8');
    }

    public writeFile(moduleId: string, relFile: string, content: string): void {
        const filePath = this.resolveModulePath(moduleId, relFile);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, content, 'utf8');
    }

    public async saveAndHotLoad(moduleId: string, relFile: string, content: string): Promise<void> {
        this.writeFile(moduleId, relFile, content);
        await this.compileModule(moduleId);
        await this.loader.reloadModule(moduleId);
    }

    public async exportModuleZip(moduleId: string): Promise<{ zipPath: string; sha256: string }> {
        await this.compileModule(moduleId);
        const modDir = this.resolveModulePath(moduleId);
        const manifestPath = path.join(modDir, 'manifest.json');
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ModuleManifest;

        const outDir = path.join(this.cacheDir, 'exports');
        fs.mkdirSync(outDir, { recursive: true });
        const zipPath = path.join(outDir, `${manifest.id}-${manifest.version}.zip`);

        const zip = new AdmZip();
        zip.addLocalFolder(modDir);
        zip.writeZip(zipPath);

        const sha256 = crypto
        .createHash('sha256')
        .update(fs.readFileSync(zipPath))
        .digest('hex');

        return { zipPath, sha256 };
    }
}
