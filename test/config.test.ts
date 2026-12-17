import { describe, it, expect } from 'vitest';
import { loadConfig, ConfigError } from '../src/config.js';

describe('loadConfig', () => {
  it('should load config with defaults', () => {
    const env = { TARGET_REPO: '/tmp/repo' };
    const cfg = loadConfig(env, '/cwd');
    expect(cfg.targetRepo).toBe('/tmp/repo');
    expect(cfg.maxRunUsd).toBe(2);
    expect(cfg.models.saboteur).toEqual([
      'nvidia:nvidia/nemotron-3-ultra-550b-a55b',
      'nvidia:minimaxai/minimax-m3.1-flash',
      'google:gemini-3.1-flash-lite',
      'ollama:qwen2.5:7b',
    ]);
    expect(cfg.models.hunter).toEqual([
      'nvidia:nvidia/nemotron-3-ultra-550b-a55b',
      'nvidia:moonshotai/kimi-k3.1-pro',
      'nvidia:qwen/qwen4-35b-a3b',
      'google:gemini-3.1-flash-lite',
    ]);
    expect(cfg.tirionTimeoutS).toBe(420);
  });

  it('should throw if TARGET_REPO is missing', () => {
    expect(() => loadConfig({}, '/cwd')).toThrow(ConfigError);
  });

  it('should validate positive numbers', () => {
    const env = { TARGET_REPO: '/tmp/repo', MAX_RUN_USD: '-1' };
    expect(() => loadConfig(env, '/cwd')).toThrow(ConfigError);
  });
});
