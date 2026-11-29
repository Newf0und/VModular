import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type { ModuleManager } from './loader.js';
import type {
    ModuleChannelRelease,
    ReleaseChannel,
    StoreModuleEntry,
    StoreRegistry,
} from './types.js';

export interface StoreConfig {
    registryUrl: string;
    coreVersion: string;
    modulesDir: string;
    cacheDir: string;
    dataDir: string;
}

export interface InstalledModuleRecord {
    id: string;
    version: string;
    channel: ReleaseChannel;
    installedAt: string;
    archivePath?: string;
}

function compareSemver(a: string, b: string): number {
    const cleanA = a.replace(/^v/, '').split('-')[0].split('.').map(Number);
    const cleanB = b.replace(/^v/, '').split('-')[0].split('.').map(Number);
    const len = Math.max(cleanA.length, cleanB.length);
    for (let i = 0; i < len; i++) {
        const diff = (cleanA[i] ?? 0) - (cleanB[i] ?? 0);
        if (diff !== 0) return diff;
    }
    return 0;
}

function sha256File(filePath: string): string {
    const hash = crypto.createHash('sha256');
    hash.update(fs.readFileSync(filePath));
    return hash.digest('hex').toLowerCase();
}

export class ModuleStore {
    private readonly statePath: string;
    private readonly downloadsDir: string;
    private installed = new Map<string, InstalledModuleRecord>();

    constructor(
        private readonly config: StoreConfig,
            private readonly loader: ModuleManager
    ) {
        this.downloadsDir = path.join(config.cacheDir, 'store-zips');
        fs.mkdirSync(this.downloadsDir, { recursive: true });
        fs.mkdirSync(path.join(config.dataDir, 'store'), { recursive: true });
        this.statePath = path.join(config.dataDir, 'store', 'installed.json');
        this.loadInstalledState();
    }

    private loadInstalledState(): void {
        if (!fs.existsSync(this.statePath)) return;
        try {
            const list = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as InstalledModuleRecord[];
            for (const item of list) {
                this.installed.set(item.id, item);
            }
        } catch (err) {
            console.warn('[Store] Failed reading installed.json:', err);
        }
    }

    private saveInstalledState(): void {
        fs.writeFileSync(this.statePath, JSON.stringify([...this.installed.values()], null, 2), 'utf8');
    }

    public getInstalled(moduleId: string): InstalledModuleRecord | undefined {
        return this.installed.get(moduleId);
    }

    public listInstalled(): InstalledModuleRecord[] {
        return [...this.installed.values()];
    }

    public async fetchRegistry(): Promise<StoreRegistry> {
        const res = await fetch(this.config.registryUrl, {
            headers: { 'Cache-Control': 'no-cache' },
        });
        if (!res.ok) {
            throw new Error(`[Store] Failed to fetch registry (${res.status} ${res.statusText})`);
        }
        return (await res.json()) as StoreRegistry;
    }

    public resolveRelease(
        entry: StoreModuleEntry,
        channel: ReleaseChannel
    ): ModuleChannelRelease | undefined {
        if (channel === 'beta') {
            return entry.channels.beta ?? entry.channels.stable;
        }
        return entry.channels.stable;
    }

    private extractZipSafely(zipPath: string, targetDir: string): void {
        const zip = new AdmZip(zipPath);
        const resolvedTarget = path.resolve(targetDir);
        fs.mkdirSync(resolvedTarget, { recursive: true });

        for (const entry of zip.getEntries()) {
            const destPath = path.resolve(resolvedTarget, entry.entryName);
            if (!destPath.startsWith(resolvedTarget + path.sep) && destPath !== resolvedTarget) {
                throw new Error(`[Store] Blocked unsafe zip entry path: ${entry.entryName}`);
            }
            if (entry.isDirectory) {
                fs.mkdirSync(destPath, { recursive: true });
            } else {
                fs.mkdirSync(path.dirname(destPath), { recursive: true });
                fs.writeFileSync(destPath, entry.getData());
            }
        }
    }

    public async installOrSwitchChannel(
        moduleId: string,
        channel: ReleaseChannel
    ): Promise<InstalledModuleRecord> {
        const registry = await this.fetchRegistry();
        const modEntry = registry.modules.find((m) => m.id === moduleId);
        if (!modEntry) {
            throw new Error(`[Store] Module "${moduleId}" not found in registry.`);
        }

        const release = this.resolveRelease(modEntry, channel);
        if (!release) {
            throw new Error(`[Store] Module "${moduleId}" has no release on channel "${channel}".`);
        }

        if (compareSemver(this.config.coreVersion, release.minCoreVersion) < 0) {
            throw new Error(
                `[Store] Module "${moduleId}@${release.version}" requires core >= ${release.minCoreVersion} (current: ${this.config.coreVersion}).`
            );
        }

        const zipName = `${moduleId}-${channel}-${release.version}.zip`;
        const zipPath = path.join(this.downloadsDir, zipName);

        const response = await fetch(release.downloadUrl);
        if (!response.ok) {
            throw new Error(`[Store] Download failed (${response.status}): ${release.downloadUrl}`);
        }
        const buffer = Buffer.from(await response.arrayBuffer());
        fs.writeFileSync(zipPath, buffer);

        const actualHash = sha256File(zipPath);
        const expectedHash = release.sha256.trim().toLowerCase();
        if (actualHash !== expectedHash) {
            fs.rmSync(zipPath, { force: true });
            throw new Error(
                `[Store] SHA-256 mismatch for "${moduleId}@${release.version}". Expected ${expectedHash}, got ${actualHash}.`
            );
        }

        const targetDir = path.join(this.config.modulesDir, moduleId);
        const stagingDir = path.join(this.config.cacheDir, `stage-${moduleId}-${Date.now()}`);

        this.extractZipSafely(zipPath, stagingDir);

        if (this.loader.getLoadedIds().includes(moduleId)) {
            await this.loader.unloadModule(moduleId);
        }

        fs.rmSync(targetDir, { recursive: true, force: true });
        fs.renameSync(stagingDir, targetDir);

        const record: InstalledModuleRecord = {
            id: moduleId,
            version: release.version,
            channel,
            installedAt: new Date().toISOString(),
            archivePath: zipPath,
        };

        this.installed.set(moduleId, record);
        this.saveInstalledState();

        await this.loader.loadModule(moduleId);
        return record;
    }

    public async rollbackToCachedArchive(moduleId: string): Promise<void> {
        const current = this.installed.get(moduleId);
        if (!current?.archivePath || !fs.existsSync(current.archivePath)) {
            throw new Error(`[Store] No cached archive available to restore "${moduleId}".`);
        }

        const targetDir = path.join(this.config.modulesDir, moduleId);
        const stagingDir = path.join(this.config.cacheDir, `rollback-${moduleId}-${Date.now()}`);

        this.extractZipSafely(current.archivePath, stagingDir);

        if (this.loader.getLoadedIds().includes(moduleId)) {
            await this.loader.unloadModule(moduleId);
        }

        fs.rmSync(targetDir, { recursive: true, force: true });
        fs.renameSync(stagingDir, targetDir);
        await this.loader.loadModule(moduleId);
    }
}
