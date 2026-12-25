/**
 * 桌面端加密原子持久化存储
 * 使用本机硬件指纹派生密钥 + AES-256-GCM 落盘加密（omnivpn-state.enc）
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BUILTIN_SCENARIOS,
  DEFAULT_SUBSTORE_PIPELINE,
  createDefaultSettings,
  mergeBuiltinScenarios,
} from '@omnivpn/core';
import type {
  AdblockRewriteRule,
  AppSettings,
  ChainProxyConfig,
  OverrideScript,
  PlatformOS,
  ProxyGroupConfig,
  RoutingRule,
  ScenarioProfile,
  SubStorePipelineConfig,
  SubscriptionSource,
  UnifiedNode,
} from '@omnivpn/core';

export interface PersistedData {
  settings: AppSettings;
  subscriptions: SubscriptionSource[];
  nodes: UnifiedNode[];
  proxyGroups: ProxyGroupConfig[];
  chains: ChainProxyConfig[];
  rules: RoutingRule[];
  rewrites: AdblockRewriteRule[];
  scenarios: ScenarioProfile[];
  subStorePipeline: SubStorePipelineConfig;
  overrideScripts: OverrideScript[];
  activeNodeId?: string;
  activeChainId?: string;
}

export function detectDesktopPlatform(): PlatformOS {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'macos';
  return 'linux';
}

const STORE_AAD = Buffer.from('omnivpn-open-local-store-v1', 'utf8');

function deriveMachineKey(): Buffer {
  const fingerprint = `${os.hostname()}|${os.homedir()}|${process.platform}|${process.arch}|com.omnivpn.open`;
  return crypto.scryptSync(fingerprint, 'omnivpn-open-local-vault-salt-v1', 32);
}

export class DesktopStore {
  private readonly encPath: string;
  private readonly key: Buffer;
  private data: PersistedData;

  constructor(private readonly dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.encPath = path.join(dataDir, 'omnivpn-state.enc');
    this.key = deriveMachineKey();
    this.data = this.load();
  }

  getDataDir(): string {
    return this.dataDir;
  }

  get(): PersistedData {
    return this.data;
  }

  save(patch?: Partial<PersistedData>): PersistedData {
    if (patch) {
      this.data = { ...this.data, ...patch };
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(STORE_AAD);
    const plain = Buffer.from(JSON.stringify(this.data), 'utf8');
    const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
    const tag = cipher.getAuthTag();
    const envelope = JSON.stringify({
      v: 1,
      alg: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: encrypted.toString('base64'),
    });
    const tmp = `${this.encPath}.tmp`;
    fs.writeFileSync(tmp, envelope, 'utf8');
    fs.renameSync(tmp, this.encPath);
    return this.data;
  }

  private load(): PersistedData {
    const defaults: PersistedData = {
      settings: createDefaultSettings(detectDesktopPlatform()),
      subscriptions: [],
      nodes: [],
      proxyGroups: [],
      chains: [],
      rules: [],
      rewrites: [],
      scenarios: BUILTIN_SCENARIOS,
      subStorePipeline: DEFAULT_SUBSTORE_PIPELINE,
      overrideScripts: [],
    };

    try {
      if (fs.existsSync(this.encPath)) {
        const env = JSON.parse(fs.readFileSync(this.encPath, 'utf8')) as {
          v?: number;
          iv?: string;
          tag?: string;
          data?: string;
        };
        if (env.v === 1 && env.iv && env.tag && env.data) {
          const decipher = crypto.createDecipheriv(
            'aes-256-gcm',
            this.key,
            Buffer.from(env.iv, 'base64'),
          );
          decipher.setAAD(STORE_AAD);
          decipher.setAuthTag(Buffer.from(env.tag, 'base64'));
          const plain = Buffer.concat([
            decipher.update(Buffer.from(env.data, 'base64')),
            decipher.final(),
          ]).toString('utf8');
          const parsed = JSON.parse(plain) as Partial<PersistedData>;
          return {
            ...defaults,
            ...parsed,
            scenarios: mergeBuiltinScenarios(parsed.scenarios),
            settings: { ...defaults.settings, ...(parsed.settings || {}) },
          };
        }
      }
    } catch {
      // 解密失败或损坏时回退默认值
    }
    return defaults;
  }
}
